import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { ensureDesktopDirectories, resolveDesktopPaths } from '../../apps/desktop/src/bootstrap';
import {
  clearRuntimeState,
  readRuntimeState,
  reclaimOrphanedProcesses,
  runtimeStateFile,
  writeRuntimeState,
  type ProcessProbe,
} from '../../apps/desktop/src/recovery';

const temporaryDirectories: string[] = [];
afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function desktopPaths() {
  const userData = await mkdtemp(join(tmpdir(), 'orbit-recovery-'));
  temporaryDirectories.push(userData);
  const paths = resolveDesktopPaths(userData);
  await ensureDesktopDirectories(paths);
  return paths;
}

class FakeProbe implements ProcessProbe {
  readonly alive = new Set<number>();
  readonly commandLines = new Map<number, string>();
  readonly signals: { pid: number; signal: NodeJS.Signals }[] = [];
  readonly delays: number[] = [];

  constructor(
    private readonly onTerminate: 'exit' | 'ignore' = 'exit',
    private readonly delayHook: () => Promise<void> = async () => undefined,
  ) {}

  isAlive(pid: number): boolean {
    return this.alive.has(pid);
  }

  async commandLine(pid: number): Promise<string | undefined> {
    return this.commandLines.get(pid);
  }

  killGroup(pid: number, signal: NodeJS.Signals): void {
    this.signals.push({ pid, signal });
    if (signal === 'SIGKILL' || this.onTerminate === 'exit') this.alive.delete(pid);
  }

  async delay(milliseconds: number): Promise<void> {
    this.delays.push(milliseconds);
    await this.delayHook();
  }
}

describe('desktop runtime state', () => {
  it('persists running service pids atomically with owner-only permissions', async () => {
    const paths = await desktopPaths();
    await writeRuntimeState(
      paths,
      [
        { name: 'api', pid: 101 },
        { name: 'worker', pid: 102 },
        { name: 'not-started', pid: undefined },
      ],
      { ownerPid: 100 },
    );

    const file = runtimeStateFile(paths);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    const state = await readRuntimeState(paths);
    expect(state).toMatchObject({ version: 1, ownerPid: 100 });
    expect(state?.services).toEqual([
      { name: 'api', pid: 101 },
      { name: 'worker', pid: 102 },
    ]);
    expect(JSON.parse(await readFile(file, 'utf8')).services).toHaveLength(2);

    await clearRuntimeState(paths);
    await expect(readRuntimeState(paths)).resolves.toBeUndefined();
    await expect(clearRuntimeState(paths)).resolves.toBeUndefined();
  });

  it('ignores a missing, corrupt or foreign runtime file instead of crashing startup', async () => {
    const paths = await desktopPaths();
    await expect(readRuntimeState(paths)).resolves.toBeUndefined();

    await writeFile(runtimeStateFile(paths), '{not json', { mode: 0o600 });
    await expect(readRuntimeState(paths)).resolves.toBeUndefined();

    await writeFile(runtimeStateFile(paths), JSON.stringify({ version: 99, services: [] }), { mode: 0o600 });
    await expect(readRuntimeState(paths)).resolves.toBeUndefined();

    await writeFile(runtimeStateFile(paths), JSON.stringify({ version: 1, ownerPid: 1, startedAt: 'now', services: [{ name: 'api', pid: '9' }] }), {
      mode: 0o600,
    });
    await expect(readRuntimeState(paths)).resolves.toBeUndefined();
  });
});

describe('desktop orphan reclamation after a forced restart', () => {
  it('terminates live Orbit children from a previous instance, escalating to SIGKILL', async () => {
    const paths = await desktopPaths();
    await writeRuntimeState(
      paths,
      [
        { name: 'api', pid: 201 },
        { name: 'worker', pid: 202 },
      ],
      { ownerPid: 200 },
    );
    const probe = new FakeProbe('ignore');
    probe.alive.add(201);
    probe.alive.add(202);
    probe.commandLines.set(201, `/usr/bin/electron ${join(paths.data, 'backend/api.mjs')}`);
    probe.commandLines.set(202, `/usr/bin/electron ${join(paths.data, 'backend/worker.mjs')}`);

    const result = await reclaimOrphanedProcesses({
      paths,
      markers: [join(paths.data, 'backend/api.mjs'), join(paths.data, 'backend/worker.mjs')],
      probe,
      selfPid: 999,
      terminateTimeoutMs: 25,
    });

    expect(result.reclaimed).toEqual([201, 202]);
    expect(result.skipped).toEqual([]);
    expect(probe.signals).toEqual([
      { pid: 201, signal: 'SIGTERM' },
      { pid: 201, signal: 'SIGKILL' },
      { pid: 202, signal: 'SIGTERM' },
      { pid: 202, signal: 'SIGKILL' },
    ]);
    expect(probe.delays).toEqual([25, 25]);
    await expect(readRuntimeState(paths)).resolves.toBeUndefined();
  });

  it('never signals itself, dead pids or a live process that is not an Orbit child', async () => {
    const paths = await desktopPaths();
    await writeRuntimeState(
      paths,
      [
        { name: 'api', pid: 301 },
        { name: 'worker', pid: 302 },
        { name: 'stale', pid: 303 },
      ],
      { ownerPid: 300 },
    );
    const probe = new FakeProbe();
    probe.alive.add(301); // this process
    probe.alive.add(302); // unrelated process
    probe.commandLines.set(301, '/usr/bin/electron /opt/Orbit/resources/backend/api.mjs');
    probe.commandLines.set(302, '/usr/bin/some-other-server --port 3000');
    // 303 is recorded but not alive.

    const result = await reclaimOrphanedProcesses({ paths, markers: ['/opt/Orbit/resources/backend/api.mjs'], probe, selfPid: 301 });

    expect(result.reclaimed).toEqual([]);
    expect(result.skipped).toEqual([302]);
    expect(probe.signals).toEqual([]);
  });

  it('refuses to reclaim services owned by a still-running instance', async () => {
    const paths = await desktopPaths();
    await writeRuntimeState(paths, [{ name: 'api', pid: 601 }], { ownerPid: 600 });
    const probe = new FakeProbe();
    probe.alive.add(600);
    probe.alive.add(601);
    probe.commandLines.set(601, '/opt/Orbit/resources/backend/api.mjs');

    const result = await reclaimOrphanedProcesses({ paths, markers: ['/opt/Orbit/resources/backend/api.mjs'], probe, selfPid: 999 });

    expect(result.ownerRunning).toBe(true);
    expect(result.reclaimed).toEqual([]);
    expect(result.skipped).toEqual([601]);
    expect(probe.signals).toEqual([]);
    // The runtime file is kept so the running instance stays discoverable.
    await expect(readRuntimeState(paths)).resolves.toBeDefined();
  });

  it('reclaims an orphaned PostgreSQL cluster recorded in postmaster.pid', async () => {
    const paths = await desktopPaths();
    await writeFile(join(paths.postgresData, 'PG_VERSION'), '18\n');
    await writeFile(join(paths.postgresData, 'postmaster.pid'), '401\n/host/data\n1700000000\n5432\n', { mode: 0o600 });
    const probe = new FakeProbe();
    probe.alive.add(401);
    probe.commandLines.set(401, `/usr/lib/postgresql/18/bin/postgres -D ${paths.postgresData}`);

    const result = await reclaimOrphanedProcesses({ paths, markers: ['/opt/Orbit/resources/backend/api.mjs'], postgresMarker: paths.postgresData, probe });

    expect(result.reclaimed).toEqual([401]);
    expect(probe.signals).toEqual([{ pid: 401, signal: 'SIGTERM' }]);
  });

  it('leaves a stale postmaster.pid alone when its pid was reused by another process', async () => {
    const paths = await desktopPaths();
    await writeFile(join(paths.postgresData, 'postmaster.pid'), '402\n/host/data\n1700000000\n5432\n', { mode: 0o600 });
    const probe = new FakeProbe();
    probe.alive.add(402);
    probe.commandLines.set(402, '/usr/bin/unrelated-service');

    const result = await reclaimOrphanedProcesses({ paths, markers: [], postgresMarker: paths.postgresData, probe });

    expect(result.reclaimed).toEqual([]);
    expect(result.skipped).toEqual([402]);
    expect(probe.signals).toEqual([]);
  });

  it('reports reclamation as unavailable when the platform cannot inspect command lines', async () => {
    const paths = await desktopPaths();
    await writeRuntimeState(paths, [{ name: 'api', pid: 501 }], { ownerPid: 500 });
    const probe = new FakeProbe();
    probe.alive.add(501);
    // commandLine returns undefined, as on a platform without /proc.
    const result = await reclaimOrphanedProcesses({ paths, markers: ['/opt/Orbit/resources/backend/api.mjs'], probe });
    expect(result.reclaimed).toEqual([]);
    expect(result.unavailable).toBe(true);
    expect(probe.signals).toEqual([]);
  });
});
