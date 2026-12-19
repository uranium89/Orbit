/**
 * A small process supervisor for the desktop backend.
 *
 * The supervisor owns the lifecycle of the child processes (PostgreSQL, API,
 * worker) and is deliberately free of Electron imports so it can be unit
 * tested with an injected spawn port. It guarantees:
 *
 * - services start in order and only report ready after their health check;
 * - a crash restarts the service with capped exponential backoff, and a
 *   service that keeps crashing ends in `failed` instead of looping forever;
 * - `stop()` walks the services in reverse order, sends SIGTERM, and escalates
 *   to SIGKILL after a timeout, so quitting the app leaves no orphans.
 */

export type ServiceRestartPolicy = 'on-failure' | 'never';

export type ServiceState = 'stopped' | 'starting' | 'running' | 'restarting' | 'stopping' | 'failed';

export interface ServiceDefinition {
  name: string;
  command: string;
  args?: string[];
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  restart?: ServiceRestartPolicy;
  maxRestarts?: number;
  startupTimeoutMs?: number;
  healthIntervalMs?: number;
  stopTimeoutMs?: number;
  healthCheck?: () => Promise<boolean>;
}

export interface SpawnRequest {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  cwd?: string;
}

export interface SupervisedChild {
  readonly pid: number | undefined;
  onExit(listener: (code: number | null, signal: NodeJS.Signals | null) => void): () => void;
  onError(listener: (error: Error) => void): () => void;
  kill(signal: NodeJS.Signals | number): void;
}

export type SpawnService = (request: SpawnRequest) => SupervisedChild;

export type SupervisorEvent =
  | { type: 'service.starting'; service: string }
  | { type: 'service.ready'; service: string; pid: number | undefined }
  | { type: 'service.exited'; service: string; code: number | null; signal: NodeJS.Signals | null }
  | { type: 'service.restarting'; service: string; attempt: number; delayMs: number }
  | { type: 'service.failed'; service: string; reason: string }
  | { type: 'supervisor.stopped' };

export interface ServiceSnapshot {
  name: string;
  state: ServiceState;
  pid: number | undefined;
  restarts: number;
}

export interface SupervisorOptions {
  spawn: SpawnService;
  onEvent?: (event: SupervisorEvent) => void;
  /** Injected for tests; defaults to a real timer. */
  delay?: (milliseconds: number) => Promise<void>;
  restartDelayMs?: number;
  maxRestartDelayMs?: number;
}

interface ManagedService {
  definition: ServiceDefinition;
  state: ServiceState;
  child: SupervisedChild | undefined;
  restarts: number;
  exited: boolean;
  exitWaiters: Set<() => void>;
}

const DEFAULT_STARTUP_TIMEOUT_MS = 30_000;
const DEFAULT_HEALTH_INTERVAL_MS = 250;
const DEFAULT_STOP_TIMEOUT_MS = 5_000;
const DEFAULT_MAX_RESTARTS = 3;

export class ProcessSupervisor {
  private readonly spawn: SpawnService;
  private readonly onEvent: (event: SupervisorEvent) => void;
  private readonly delay: (milliseconds: number) => Promise<void>;
  private readonly restartDelayMs: number;
  private readonly maxRestartDelayMs: number;
  private readonly services = new Map<string, ManagedService>();
  private stopping = false;

  constructor(options: SupervisorOptions) {
    this.spawn = options.spawn;
    this.onEvent = options.onEvent ?? (() => undefined);
    this.delay = options.delay ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
    this.restartDelayMs = options.restartDelayMs ?? 500;
    this.maxRestartDelayMs = options.maxRestartDelayMs ?? 10_000;
  }

  snapshot(): ServiceSnapshot[] {
    return [...this.services.values()].map((service) => ({
      name: service.definition.name,
      state: service.state,
      pid: service.child?.pid,
      restarts: service.restarts,
    }));
  }

  /** Starts every service in declaration order; rolls back on the first failure. */
  async start(definitions: ServiceDefinition[]): Promise<void> {
    if (this.services.size > 0) throw new Error('The supervisor has already been started.');
    this.stopping = false;
    for (const definition of definitions) {
      this.services.set(definition.name, {
        definition,
        state: 'stopped',
        child: undefined,
        restarts: 0,
        exited: false,
        exitWaiters: new Set(),
      });
    }
    try {
      for (const service of this.services.values()) {
        await this.launch(service);
      }
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  /** Stops every service in reverse start order. Safe to call more than once. */
  async stop(): Promise<void> {
    this.stopping = true;
    const services = [...this.services.values()].reverse();
    for (const service of services) {
      if (service.state === 'stopped' || service.state === 'failed') {
        service.state = 'stopped';
        continue;
      }
      await this.stopService(service);
    }
    this.onEvent({ type: 'supervisor.stopped' });
  }

  private async launch(service: ManagedService): Promise<void> {
    if (this.stopping) return;
    const { definition } = service;
    service.state = 'starting';
    service.exited = false;
    this.onEvent({ type: 'service.starting', service: definition.name });

    const child = this.spawn({
      command: definition.command,
      args: definition.args ?? [],
      env: definition.env ?? {},
      ...(definition.cwd ? { cwd: definition.cwd } : {}),
    });
    service.child = child;

    child.onError((error) => {
      if (service.child !== child) return;
      this.onEvent({ type: 'service.failed', service: definition.name, reason: error.message });
      service.state = 'failed';
    });
    child.onExit((code, signal) => {
      if (service.child !== child) return;
      service.exited = true;
      for (const waiter of [...service.exitWaiters]) waiter();
      service.exitWaiters.clear();
      this.handleExit(service, code, signal);
    });

    const ready = await this.waitForReady(service);
    if (!ready) {
      service.state = 'failed';
      throw new Error(`${definition.name} did not become ready within ${definition.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS}ms.`);
    }
    if (service.state === 'starting') {
      service.state = 'running';
      this.onEvent({ type: 'service.ready', service: definition.name, pid: child.pid });
    }
  }

  private async waitForReady(service: ManagedService): Promise<boolean> {
    const { definition } = service;
    if (!definition.healthCheck) return true;
    const interval = definition.healthIntervalMs ?? DEFAULT_HEALTH_INTERVAL_MS;
    const timeout = definition.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS;
    const maxAttempts = Math.max(1, Math.ceil(timeout / interval));
    const deadline = Date.now() + timeout;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (this.stopping || service.exited) return false;
      try {
        if (await definition.healthCheck()) return true;
      } catch {
        // A health check that throws is simply "not ready yet".
      }
      if (attempt < maxAttempts) await this.delay(interval);
      if (Date.now() >= deadline && attempt >= maxAttempts) break;
    }
    return false;
  }

  private handleExit(service: ManagedService, code: number | null, signal: NodeJS.Signals | null): void {
    const { definition } = service;
    this.onEvent({ type: 'service.exited', service: definition.name, code, signal });

    if (this.stopping || service.state === 'stopping' || service.state === 'stopped') {
      service.state = 'stopped';
      return;
    }
    if (service.state === 'failed' || service.state === 'restarting') return;

    const policy = definition.restart ?? 'on-failure';
    if (policy === 'never' || (policy === 'on-failure' && code === 0)) {
      service.state = policy === 'never' && code !== 0 ? 'failed' : 'stopped';
      if (service.state === 'failed') {
        this.onEvent({ type: 'service.failed', service: definition.name, reason: `exited with code ${code ?? 'null'}` });
      }
      return;
    }

    const maxRestarts = definition.maxRestarts ?? DEFAULT_MAX_RESTARTS;
    if (service.restarts >= maxRestarts) {
      service.state = 'failed';
      this.onEvent({
        type: 'service.failed',
        service: definition.name,
        reason: `exited with code ${code ?? 'null'} after ${service.restarts} restarts`,
      });
      return;
    }

    service.restarts += 1;
    service.state = 'restarting';
    const delayMs = Math.min(this.restartDelayMs * 2 ** (service.restarts - 1), this.maxRestartDelayMs);
    this.onEvent({ type: 'service.restarting', service: definition.name, attempt: service.restarts, delayMs });
    void this.restart(service, delayMs);
  }

  private async restart(service: ManagedService, delayMs: number): Promise<void> {
    await this.delay(delayMs);
    if (this.stopping) return;
    try {
      await this.launch(service);
    } catch (error) {
      service.state = 'failed';
      this.onEvent({ type: 'service.failed', service: service.definition.name, reason: error instanceof Error ? error.message : 'restart failed' });
    }
  }

  private async stopService(service: ManagedService): Promise<void> {
    const child = service.child;
    if (!child) {
      service.state = 'stopped';
      return;
    }
    service.state = 'stopping';
    const timeout = service.definition.stopTimeoutMs ?? DEFAULT_STOP_TIMEOUT_MS;
    const exited = service.exited ? Promise.resolve() : new Promise<void>((resolve) => service.exitWaiters.add(resolve));

    child.kill('SIGTERM');
    const timedOut = await Promise.race([exited.then(() => false), this.delay(timeout).then(() => true)]);
    if (timedOut && !service.exited) {
      child.kill('SIGKILL');
      await Promise.race([exited, this.delay(1_000)]);
    }
    service.state = 'stopped';
  }
}
