import { chmod, mkdir, readdir, readFile, statfs, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  buildSupportBundle,
  classifyAgentFailure,
  evaluateAlerts,
  secretValuesFromEnvironment,
  summarizeRuns,
  type OperationalAlert,
  type QueueSummary,
  type RunSignal,
  type SupportBundle,
  type SupportBundleInput,
} from '@orbit/core';

import { applicationVersion } from './operations.ts';
import { availableMigrations, compareSchemas } from './schema.ts';
import type { OrbitStore, RunSignalRow } from './store.ts';

export interface DiskReading {
  path: string;
  freeBytes: number | null;
  error: string | null;
}

export interface OperationalStatus {
  generatedAt: string;
  database: { reachable: boolean; latencyMs: number | null; error: string | null };
  schema: { applied: string[]; available: string[]; compatibility: string };
  queue: QueueSummary;
  disk: DiskReading[];
  alerts: OperationalAlert[];
}

export interface OperationalOptions {
  now?: Date;
  /** Filesystems that hold the database, repositories, backups or support output. */
  diskPaths?: readonly string[];
  failureWindowSeconds?: number;
  /** Injected for a deterministic full-disk simulation in tests. */
  freeBytes?: (path: string) => Promise<number>;
  repositoryRoot?: string;
  backupRoot?: string;
  config?: SupportBundleInput['config'];
  secrets?: readonly string[];
}

export async function diskFreeBytes(path: string): Promise<number> {
  const stats = await statfs(path);
  return stats.bavail * stats.bsize;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function iso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function runSignals(rows: readonly RunSignalRow[]): RunSignal[] {
  return rows.map((row) => ({
    id: row.id,
    status: row.status,
    attempt: row.attempt,
    maxAttempts: row.maxAttempts,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    leaseOwner: row.leaseOwner,
    leaseUntil: row.leaseUntil,
    error: row.error,
  }));
}

async function readDisk(paths: readonly string[], freeBytes: (path: string) => Promise<number>): Promise<DiskReading[]> {
  const readings: DiskReading[] = [];
  for (const path of [...new Set(paths)]) {
    try {
      readings.push({ path, freeBytes: await freeBytes(path), error: null });
    } catch (error) {
      readings.push({ path, freeBytes: null, error: message(error) });
    }
  }
  return readings;
}

async function countRepositories(root: string | undefined): Promise<number> {
  if (!root) return 0;
  try {
    const entries = await readdir(root, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory() && entry.name.endsWith('.git')).length;
  } catch {
    return 0;
  }
}

async function countBackups(root: string | undefined): Promise<{ count: number; latestCreatedAt: string | null }> {
  if (!root) return { count: 0, latestCreatedAt: null };
  try {
    const names = (await readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('backup-') && !entry.name.startsWith('backup-.partial'))
      .map((entry) => entry.name)
      .sort();
    const latest = names.at(-1);
    let latestCreatedAt: string | null = null;
    if (latest) {
      try {
        const manifest = JSON.parse(await readFile(join(root, latest, 'manifest.json'), 'utf8')) as { createdAt?: unknown };
        if (typeof manifest.createdAt === 'string') latestCreatedAt = manifest.createdAt;
      } catch {
        /* A partial or unreadable backup is counted but has no trustworthy timestamp. */
      }
    }
    return { count: names.length, latestCreatedAt };
  } catch {
    return { count: 0, latestCreatedAt: null };
  }
}

/** Explicit config summary: names, modes and booleans only, never secret values. */
export function configSummaryFromEnvironment(env: NodeJS.ProcessEnv = process.env): SupportBundleInput['config'] {
  const boolean = (value: string | undefined): boolean | undefined =>
    value === undefined || value.trim() === '' ? undefined : /^(?:1|true|yes)$/i.test(value.trim());
  const credentialNames = (env.ORBIT_FA_CREDENTIAL_ENV ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  return {
    deploymentProfile: env.ORBIT_DEPLOYMENT_PROFILE === 'production' ? 'production' : 'development',
    agentMode: env.ORBIT_AGENT_MODE === 'fa' ? 'fa' : 'fake',
    outputMode: env.ORBIT_FA_OUTPUT_MODE ?? env.FA_OUTPUT_MODE ?? 'json',
    credentialNames,
    cookieSecure: boolean(env.COOKIE_SECURE) ?? false,
    trustProxy: boolean(env.ORBIT_TRUST_PROXY) ?? false,
  };
}

/**
 * Reads queue, worker, database, schema and disk signals. A failed database
 * still produces a usable report: it is marked unreachable instead of throwing.
 */
export async function collectOperationalStatus(store: OrbitStore, options: OperationalOptions = {}): Promise<OperationalStatus> {
  const now = options.now ?? new Date();
  const started = performance.now();
  let database: OperationalStatus['database'];
  try {
    await store.ping();
    database = { reachable: true, latencyMs: Math.round(performance.now() - started), error: null };
  } catch (error) {
    database = { reachable: false, latencyMs: null, error: message(error) };
  }

  let rows: RunSignalRow[] = [];
  let applied: string[] = [];
  if (database.reachable) {
    try {
      [rows, applied] = await Promise.all([store.listRunSignals(), store.listSchemaMigrations()]);
    } catch (error) {
      database = { ...database, error: message(error) };
    }
  }
  const available = await availableMigrations();
  const compatibility = database.reachable ? compareSchemas(applied, available).status : 'unknown';
  const queue = summarizeRuns(runSignals(rows), {
    now,
    ...(options.failureWindowSeconds !== undefined ? { failureWindowSeconds: options.failureWindowSeconds } : {}),
  });
  const disk = await readDisk(options.diskPaths ?? [], options.freeBytes ?? diskFreeBytes);
  const alerts = [
    ...evaluateAlerts({
      now,
      database: {
        ok: database.reachable,
        ...(database.latencyMs !== null ? { latencyMs: database.latencyMs } : {}),
        ...(database.error ? { error: database.error } : {}),
      },
      queue,
    }),
    ...disk.flatMap((reading) => evaluateAlerts({ now, disk: { path: reading.path, freeBytes: reading.freeBytes } })),
  ];
  return { generatedAt: now.toISOString(), database, schema: { applied, available, compatibility }, queue, disk, alerts };
}

/**
 * Writes a support bundle to an owner-only directory with an owner-only file.
 * The bundle is a fixed allowlist of fields; see buildSupportBundle.
 */
export async function writeSupportBundle(
  store: OrbitStore,
  options: OperationalOptions & { outputDir: string },
): Promise<{ path: string; bundle: SupportBundle }> {
  const status = await collectOperationalStatus(store, options);
  const secrets = options.secrets ?? secretValuesFromEnvironment();
  const rows = status.database.reachable ? await store.listRunSignals().catch(() => []) : [];
  const failures = rows
    .filter((row) => row.status === 'FAILED' && row.error)
    .slice(0, 50)
    .map((row) => {
      const failure = classifyAgentFailure(row.error ?? '');
      return { runId: row.id, category: failure.category, retryable: failure.retryable, message: row.error ?? '', updatedAt: iso(row.updatedAt) };
    });
  const workers = [...new Set(rows.map((row) => row.leaseOwner).filter((owner): owner is string => Boolean(owner)))].map((id) => {
    const owned = rows.filter((row) => row.leaseOwner === id);
    return {
      id,
      activeRuns: owned.length,
      leaseUntil:
        owned
          .map((row) => row.leaseUntil)
          .filter((value): value is string => Boolean(value))
          .sort()
          .at(-1) ?? null,
    };
  });
  const backups = await countBackups(options.backupRoot);
  const bundle = buildSupportBundle(
    {
      generatedAt: status.generatedAt,
      appVersion: await applicationVersion(),
      database: {
        reachable: status.database.reachable,
        ...(status.database.latencyMs !== null ? { latencyMs: status.database.latencyMs } : {}),
        ...(status.database.error ? { error: status.database.error } : {}),
      },
      schema: status.schema,
      queue: status.queue,
      failures,
      workers,
      disk: status.disk.map((entry) => ({ path: entry.path, freeBytes: entry.freeBytes, ...(entry.error ? { error: entry.error } : {}) })),
      repositories: { count: await countRepositories(options.repositoryRoot) },
      backups,
      config: options.config ?? configSummaryFromEnvironment(),
    },
    secrets,
  );
  await mkdir(options.outputDir, { recursive: true, mode: 0o700 });
  // mkdir/writeFile modes only apply on creation: tighten a pre-existing
  // support volume or bundle file as well, since bundles are diagnostics.
  await chmod(options.outputDir, 0o700);
  const path = join(options.outputDir, `orbit-support-${status.generatedAt.replace(/[:.]/g, '-')}.json`);
  await writeFile(path, `${JSON.stringify(bundle, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  await chmod(path, 0o600);
  return { path, bundle };
}
