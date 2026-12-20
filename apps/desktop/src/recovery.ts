import { chmod, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

import type { DesktopPaths } from './bootstrap.ts';

/**
 * Crash recovery for the desktop backend.
 *
 * A graceful quit stops the API, worker and PostgreSQL through the supervisor.
 * A crash or `kill -9` cannot: the children are detached process groups, so
 * they survive their parent. On the next start this module reclaims only
 * processes that provably belong to this installation (the PID is recorded in
 * `runtime.json`/`postmaster.pid` *and* its command line contains an expected
 * absolute marker), then PostgreSQL recovers its cluster from the WAL. PIDs are
 * never trusted on their own, because they can be reused by unrelated processes.
 */

export const RUNTIME_STATE_VERSION = 1 as const;

const runtimeStateSchema = z
  .object({
    version: z.literal(RUNTIME_STATE_VERSION),
    ownerPid: z.number().int().positive(),
    startedAt: z.string(),
    services: z.array(z.object({ name: z.string().min(1), pid: z.number().int().positive() }).strict()),
  })
  .strict();

export type DesktopRuntimeState = z.infer<typeof runtimeStateSchema>;

export interface RuntimeServiceInput {
  name: string;
  pid: number | undefined;
}

/** The runtime state lives next to the settings so it is removed by a full data reset. */
export function runtimeStateFile(paths: DesktopPaths): string {
  return join(paths.userData, 'runtime.json');
}

export interface WriteRuntimeStateOptions {
  ownerPid?: number;
  startedAt?: Date;
}

/** Persists the running child PIDs atomically with owner-only permissions. */
export async function writeRuntimeState(paths: DesktopPaths, services: RuntimeServiceInput[], options: WriteRuntimeStateOptions = {}): Promise<void> {
  const state: DesktopRuntimeState = {
    version: RUNTIME_STATE_VERSION,
    ownerPid: options.ownerPid ?? process.pid,
    startedAt: (options.startedAt ?? new Date()).toISOString(),
    services: services.flatMap((service) => (service.pid === undefined ? [] : [{ name: service.name, pid: service.pid }])),
  };
  const file = runtimeStateFile(paths);
  const temporary = `${file}.tmp`;
  await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, file);
  await chmod(file, 0o600);
}

/** Reads the runtime state; a missing, corrupt or foreign file is simply ignored. */
export async function readRuntimeState(paths: DesktopPaths): Promise<DesktopRuntimeState | undefined> {
  let raw: string;
  try {
    raw = await readFile(runtimeStateFile(paths), 'utf8');
  } catch {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  const result = runtimeStateSchema.safeParse(parsed);
  return result.success ? result.data : undefined;
}

export async function clearRuntimeState(paths: DesktopPaths): Promise<void> {
  const file = runtimeStateFile(paths);
  await rm(file, { force: true });
  await rm(`${file}.tmp`, { force: true });
}

/** The OS operations recovery needs, injectable so the policy is unit tested. */
export interface ProcessProbe {
  isAlive(pid: number): boolean;
  /** The full command line, or undefined when the platform cannot report it. */
  commandLine(pid: number): Promise<string | undefined>;
  killGroup(pid: number, signal: NodeJS.Signals): void;
  delay(milliseconds: number): Promise<void>;
}

export function createProcessProbe(): ProcessProbe {
  return {
    isAlive(pid) {
      try {
        process.kill(pid, 0);
        return true;
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'EPERM';
      }
    },
    async commandLine(pid) {
      try {
        const raw = await readFile(`/proc/${pid}/cmdline`);
        return raw
          .toString('utf8')
          .split('\0')
          .filter((part) => part.length > 0)
          .join(' ');
      } catch {
        return undefined;
      }
    },
    killGroup(pid, signal) {
      try {
        // The children were spawned detached, so the PID is also the process group.
        process.kill(-pid, signal);
      } catch {
        try {
          process.kill(pid, signal);
        } catch {
          return;
        }
      }
    },
    delay(milliseconds) {
      return new Promise((resolve) => setTimeout(resolve, milliseconds));
    },
  };
}

export interface ReclaimOptions {
  paths: DesktopPaths;
  /** Absolute paths that identify this installation's API/worker children. */
  markers: string[];
  /** Absolute path that identifies this installation's PostgreSQL cluster. */
  postgresMarker?: string;
  probe?: ProcessProbe;
  selfPid?: number;
  onLog?: (message: string) => void;
  terminateTimeoutMs?: number;
}

export interface ReclaimResult {
  /** PIDs that were signalled (SIGTERM, then SIGKILL if they did not exit). */
  reclaimed: number[];
  /** Live PIDs deliberately left alone because they are not this installation. */
  skipped: number[];
  /** True when a live candidate could not be inspected on this platform. */
  unavailable: boolean;
  /** True when another live Orbit instance owns the runtime state. */
  ownerRunning: boolean;
}

interface Candidate {
  pid: number;
  markers: string[];
  source: string;
}

async function readPostmasterPid(dataDir: string): Promise<number | undefined> {
  try {
    const raw = await readFile(join(dataDir, 'postmaster.pid'), 'utf8');
    const pid = Number.parseInt(raw.split('\n', 1)[0] ?? '', 10);
    return Number.isInteger(pid) && pid > 1 ? pid : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Terminates children left behind by a crashed instance. Safe to call on every
 * start: with no leftovers it only reads two small files.
 */
export async function reclaimOrphanedProcesses(options: ReclaimOptions): Promise<ReclaimResult> {
  const probe = options.probe ?? createProcessProbe();
  const selfPid = options.selfPid ?? process.pid;
  const log = options.onLog ?? (() => undefined);
  const terminateTimeoutMs = options.terminateTimeoutMs ?? 5_000;
  const runtime = await readRuntimeState(options.paths);

  const candidates = new Map<number, Candidate>();
  for (const service of runtime?.services ?? []) {
    candidates.set(service.pid, { pid: service.pid, markers: options.markers, source: `runtime.json (${service.name})` });
  }
  const postmasterPid = await readPostmasterPid(options.paths.postgresData);
  const postgresMarker = options.postgresMarker;
  if (postmasterPid !== undefined && postgresMarker !== undefined) {
    candidates.set(postmasterPid, { pid: postmasterPid, markers: [postgresMarker], source: 'postmaster.pid' });
  }

  const matched: Candidate[] = [];
  const skipped: number[] = [];
  let unavailable = false;
  for (const candidate of candidates.values()) {
    if (candidate.pid <= 1 || candidate.pid === selfPid) continue;
    if (!probe.isAlive(candidate.pid)) continue;
    const commandLine = await probe.commandLine(candidate.pid);
    if (commandLine === undefined) {
      unavailable = true;
      continue;
    }
    if (!candidate.markers.some((marker) => marker.length > 0 && commandLine.includes(marker))) {
      skipped.push(candidate.pid);
      log(`Leaving pid ${candidate.pid} alone (${candidate.source}): its command line does not belong to this Orbit installation.`);
      continue;
    }
    matched.push(candidate);
  }

  const ownerRunning = runtime !== undefined && runtime.ownerPid !== selfPid && probe.isAlive(runtime.ownerPid) && matched.length > 0;
  if (ownerRunning) {
    log(`Another Orbit instance (pid ${runtime.ownerPid}) is still running; not reclaiming its services.`);
    return { reclaimed: [], skipped: [...skipped, ...matched.map((candidate) => candidate.pid)], unavailable, ownerRunning };
  }

  const reclaimed: number[] = [];
  for (const candidate of matched) {
    log(`Reclaiming orphaned Orbit process ${candidate.pid} (${candidate.source}).`);
    probe.killGroup(candidate.pid, 'SIGTERM');
    await probe.delay(terminateTimeoutMs);
    if (probe.isAlive(candidate.pid)) probe.killGroup(candidate.pid, 'SIGKILL');
    reclaimed.push(candidate.pid);
  }

  await clearRuntimeState(options.paths);
  return { reclaimed, skipped, unavailable, ownerRunning };
}
