import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import {
  buildBackendEnvironment,
  createDatabaseUrl,
  ensureDesktopDirectories,
  forwardAgentEnvironment,
  loadOrCreateSettings,
  resolveDesktopPaths,
  resolveRuntimeLayout,
  type DesktopPaths,
  type DesktopSettings,
  type RuntimeLayout,
} from './bootstrap.ts';
import { createProcessSpawner } from './child-process.ts';
import type { DesktopStatusPayload } from './ipc.ts';
import { findFreePort, requireFreePort } from './ports.ts';
import { createEmbeddedPostgres, type PostgresController } from './postgres.ts';
import { clearRuntimeState, reclaimOrphanedProcesses, writeRuntimeState } from './recovery.ts';
import { ProcessSupervisor, type ServiceDefinition, type ServiceSnapshot, type SpawnService, type SupervisorEvent } from './supervisor.ts';
import { startUiServer, type UiServer } from './ui-server.ts';

const execFileAsync = promisify(execFile);

/**
 * Owns the local Orbit backend for one desktop window: embedded PostgreSQL,
 * migrations, the API, the worker and the local UI origin. Nothing here talks
 * to Docker or Compose, and every port is loopback-only.
 */

export interface DesktopBackendOptions {
  userData: string;
  appPath: string;
  resourcesPath: string;
  isPackaged: boolean;
  env?: NodeJS.ProcessEnv;
  onStatus?: (status: DesktopStatusPayload) => void;
  onLog?: (entry: { stream: 'stdout' | 'stderr'; message: string }) => void;
  spawn?: SpawnService;
  createPostgres?: typeof createEmbeddedPostgres;
  startUi?: typeof startUiServer;
  runCommand?: (command: string, args: string[], options: { env: NodeJS.ProcessEnv; cwd: string }) => Promise<void>;
  fetchImpl?: typeof fetch;
  /** Overrides the dev/packaged layout; used by the headless bundled smoke. */
  layout?: RuntimeLayout;
}

export class DesktopBackend {
  private readonly options: DesktopBackendOptions;
  private readonly env: NodeJS.ProcessEnv;
  private readonly layout: RuntimeLayout;
  private paths: DesktopPaths | undefined;
  private settings: DesktopSettings | undefined;
  private postgres: PostgresController | undefined;
  private ui: UiServer | undefined;
  private supervisor: ProcessSupervisor | undefined;
  private status: DesktopStatusPayload = { phase: 'starting', message: 'Starting Orbit…', services: [] };
  private stopped = false;

  constructor(options: DesktopBackendOptions) {
    this.options = options;
    this.env = options.env ?? process.env;
    this.layout = options.layout ?? resolveRuntimeLayout({ appPath: options.appPath, resourcesPath: options.resourcesPath, isPackaged: options.isPackaged });
  }

  currentStatus(): DesktopStatusPayload {
    return this.status;
  }

  async start(): Promise<DesktopStatusPayload> {
    this.stopped = false;
    try {
      this.update({ phase: 'starting', message: 'Preparing the local data directory…', services: [] });
      this.paths = resolveDesktopPaths(this.options.userData);
      await ensureDesktopDirectories(this.paths);
      const { settings } = await loadOrCreateSettings({ userData: this.options.userData, env: this.env });
      this.settings = settings;

      this.update({ phase: 'starting', message: 'Checking for a previous Orbit instance…', services: [] });
      const reclaim = await reclaimOrphanedProcesses({
        paths: this.paths,
        markers: [this.layout.apiEntry, this.layout.workerEntry, this.paths.postgresData],
        postgresMarker: this.paths.postgresData,
        onLog: (message) => this.options.onLog?.({ stream: 'stdout', message }),
      });
      if (reclaim.ownerRunning) {
        throw new Error(
          'Orbit is already running in another window. Close it first; if no Orbit window is open, delete runtime.json in the Orbit data directory and start again.',
        );
      }
      if (reclaim.unavailable) {
        this.options.onLog?.({
          stream: 'stdout',
          message:
            'Could not inspect previous processes on this platform; if startup fails with a busy port or database lock, close the leftover Orbit processes.',
        });
      }

      this.update({ phase: 'starting', message: 'Selecting local ports…', services: [] });
      const apiPort = await this.choosePort('ORBIT_DESKTOP_API_PORT', 3000, 'Orbit API');
      const workerPort = await this.choosePort('ORBIT_DESKTOP_WORKER_PORT', 3001, 'Orbit worker health');
      const postgresPort = await this.choosePort('ORBIT_DESKTOP_POSTGRES_PORT', 55_432, 'Orbit PostgreSQL');

      this.update({ phase: 'starting', message: 'Starting the embedded PostgreSQL instance…', services: [] });
      const createPostgres = this.options.createPostgres ?? createEmbeddedPostgres;
      this.postgres = createPostgres({
        dataDir: this.paths.postgresData,
        port: postgresPort,
        user: 'orbit',
        password: settings.databasePassword,
        database: 'orbit',
        ...(this.options.onLog ? { onLog: (message: string) => this.options.onLog?.({ stream: 'stdout', message }) } : {}),
      });
      await this.postgres.initialise();
      await this.postgres.start();
      await this.postgres.createDatabase('orbit');

      const databaseUrl = createDatabaseUrl({ port: postgresPort, user: 'orbit', password: settings.databasePassword, database: 'orbit' });
      const backendEnvironment = buildBackendEnvironment({ settings, paths: this.paths, databaseUrl, apiPort, workerHealthPort: workerPort });
      const childEnvironment: NodeJS.ProcessEnv = {
        PATH: this.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
        LANG: this.env.LANG ?? 'C.UTF-8',
        HOME: this.paths.data,
        TMPDIR: this.env.TMPDIR ?? '/tmp',
        ELECTRON_RUN_AS_NODE: '1',
        // The AppImage runtime (and Linux packaging in general) puts its shared
        // libraries here; the Electron-as-Node children need the same search path.
        ...(this.env.LD_LIBRARY_PATH ? { LD_LIBRARY_PATH: this.env.LD_LIBRARY_PATH } : {}),
        ...backendEnvironment,
        ...forwardAgentEnvironment(this.env),
      };

      this.update({ phase: 'starting', message: 'Applying database migrations…', services: [] });
      await this.migrate(childEnvironment);

      this.update({ phase: 'starting', message: 'Serving the Orbit UI…', services: [] });
      const apiOrigin = `http://127.0.0.1:${apiPort}`;
      const startUi = this.options.startUi ?? startUiServer;
      this.ui = await startUi({ webRoot: this.layout.webRoot, apiOrigin, host: '127.0.0.1', port: 0 });

      const spawn = this.options.spawn ?? createProcessSpawner(this.options.onLog ? { onLog: this.options.onLog } : {});
      const fetchImpl = this.options.fetchImpl ?? fetch;
      this.supervisor = new ProcessSupervisor({ spawn, onEvent: (event) => this.handleSupervisorEvent(event) });
      const definitions: ServiceDefinition[] = [
        {
          name: 'api',
          command: process.execPath,
          args: [this.layout.apiEntry],
          cwd: this.layout.backendRoot,
          env: childEnvironment,
          startupTimeoutMs: 90_000,
          stopTimeoutMs: 10_000,
          healthCheck: () => this.checkHealth(fetchImpl, `${apiOrigin}/health/ready`),
        },
        {
          name: 'worker',
          command: process.execPath,
          args: [this.layout.workerEntry],
          cwd: this.layout.backendRoot,
          env: childEnvironment,
          startupTimeoutMs: 60_000,
          stopTimeoutMs: 10_000,
          healthCheck: () => this.checkHealth(fetchImpl, `http://127.0.0.1:${workerPort}/health/ready`),
        },
      ];
      this.update({ phase: 'starting', message: 'Starting the Orbit API and worker…', services: this.supervisor.snapshot() });
      await this.supervisor.start(definitions);
      await this.persistRuntimeState();

      return this.update({
        phase: 'ready',
        message: 'Orbit is ready.',
        uiUrl: this.ui.url,
        services: this.supervisor.snapshot(),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Orbit could not start.';
      await this.stop();
      this.update({ phase: 'failed', message, services: [] });
      throw error;
    }
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    await this.supervisor?.stop().catch(() => undefined);
    this.supervisor = undefined;
    await this.ui?.close().catch(() => undefined);
    this.ui = undefined;
    await this.postgres?.stop().catch(() => undefined);
    this.postgres = undefined;
    if (this.paths) await clearRuntimeState(this.paths).catch(() => undefined);
    this.update({ phase: 'stopped', message: 'Orbit stopped.', services: [] });
  }

  /** Stops and starts the whole backend; used by the retry IPC action. */
  async retry(): Promise<void> {
    await this.stop();
    await this.start();
  }

  private migrate(environment: NodeJS.ProcessEnv): Promise<void> {
    if (!this.options.runCommand)
      return execFileAsync(process.execPath, [this.layout.migrateEntry], { env: environment, cwd: this.layout.backendRoot, timeout: 120_000 }).then(
        () => undefined,
      );
    return this.options.runCommand(process.execPath, [this.layout.migrateEntry], { env: environment, cwd: this.layout.backendRoot });
  }

  private async choosePort(environmentName: string, preferred: number, label: string): Promise<number> {
    const configured = this.env[environmentName];
    if (configured !== undefined && configured !== '') return requireFreePort(Number(configured), { label, envName: environmentName });
    return findFreePort({ start: preferred, label });
  }

  /** Records the child PIDs so the next start can reclaim them after a crash. */
  private async persistRuntimeState(): Promise<void> {
    if (this.stopped || !this.paths) return;
    const services = (this.supervisor?.snapshot() ?? []).map(({ name, pid }) => ({ name, pid }));
    await writeRuntimeState(this.paths, services).catch(() => undefined);
  }

  private async checkHealth(fetchImpl: typeof fetch, url: string): Promise<boolean> {
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(2_000) });
      return response.ok;
    } catch {
      return false;
    }
  }

  private handleSupervisorEvent(event: SupervisorEvent): void {
    void this.persistRuntimeState();
    if (event.type === 'service.failed') {
      this.update({ phase: 'failed', message: `${event.service} failed: ${event.reason}`, services: this.supervisor?.snapshot() ?? [] });
      return;
    }
    if (event.type === 'service.restarting') {
      this.update({
        phase: 'starting',
        message: `Restarting ${event.service} (attempt ${event.attempt})…`,
        services: this.supervisor?.snapshot() ?? [],
      });
      return;
    }
    if (event.type === 'service.ready' || event.type === 'service.exited') {
      this.update({ ...this.status, services: this.supervisor?.snapshot() ?? [] });
    }
  }

  private update(status: DesktopStatusPayload): DesktopStatusPayload {
    this.status = status;
    this.options.onStatus?.(status);
    return status;
  }
}

export type { ServiceSnapshot };
