import { describe, expect, it } from 'vitest';

import {
  ProcessSupervisor,
  type ServiceDefinition,
  type SpawnRequest,
  type SpawnService,
  type SupervisedChild,
  type SupervisorEvent,
} from '../../apps/desktop/src/supervisor';

class FakeChild implements SupervisedChild {
  readonly signals: (NodeJS.Signals | number)[] = [];
  killed = false;
  private exitListeners = new Set<(code: number | null, signal: NodeJS.Signals | null) => void>();
  private errorListeners = new Set<(error: Error) => void>();

  constructor(
    readonly pid: number,
    private readonly killOrder: number[] = [],
  ) {}

  onExit(listener: (code: number | null, signal: NodeJS.Signals | null) => void): () => void {
    this.exitListeners.add(listener);
    return () => this.exitListeners.delete(listener);
  }

  onError(listener: (error: Error) => void): () => void {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  }

  kill(signal: NodeJS.Signals | number): void {
    this.signals.push(signal);
    this.killOrder.push(this.pid);
    this.killed = true;
  }

  exit(code: number | null, signal: NodeJS.Signals | null = null): void {
    for (const listener of [...this.exitListeners]) listener(code, signal);
  }

  fail(error: Error): void {
    for (const listener of [...this.errorListeners]) listener(error);
  }
}

function harness() {
  const children: FakeChild[] = [];
  const requests: SpawnRequest[] = [];
  const events: SupervisorEvent[] = [];
  const delays: number[] = [];
  const killOrder: number[] = [];
  let nextPid = 100;
  const spawn: SpawnService = (request) => {
    requests.push(request);
    const child = new FakeChild(nextPid++, killOrder);
    children.push(child);
    return child;
  };
  const supervisor = new ProcessSupervisor({
    spawn,
    onEvent: (event) => events.push(event),
    delay: async (milliseconds) => {
      delays.push(milliseconds);
    },
    restartDelayMs: 10,
    maxRestartDelayMs: 40,
  });
  return { supervisor, children, requests, events, delays, killOrder };
}

const api: ServiceDefinition = {
  name: 'api',
  command: '/usr/bin/electron',
  args: ['--run-as-node', 'apps/api/src/server.ts'],
  env: { ORBIT_ADMIN_PASSWORD: 'not-logged' },
};

describe('desktop process supervisor', () => {
  it('starts services in order and reports them ready', async () => {
    const { supervisor, requests, events } = harness();
    await supervisor.start([{ ...api, name: 'postgres' }, api]);
    expect(requests.map((request) => request.args.at(-1))).toEqual(['apps/api/src/server.ts', 'apps/api/src/server.ts']);
    expect(events.filter((event) => event.type === 'service.ready')).toHaveLength(2);
    expect(supervisor.snapshot().map((service) => [service.name, service.state])).toEqual([
      ['postgres', 'running'],
      ['api', 'running'],
    ]);
    await supervisor.stop();
  });

  it('waits for a health check before declaring a service ready', async () => {
    const { supervisor, events } = harness();
    let attempts = 0;
    await supervisor.start([
      {
        ...api,
        healthCheck: async () => {
          attempts += 1;
          return attempts >= 3;
        },
        healthIntervalMs: 1,
      },
    ]);
    expect(attempts).toBe(3);
    expect(events).toContainEqual({ type: 'service.ready', service: 'api', pid: 100 });
    await supervisor.stop();
  });

  it('restarts a crashed service with capped backoff and gives up after the limit', async () => {
    const { supervisor, children, events, delays } = harness();
    await supervisor.start([{ ...api, maxRestarts: 2 }]);
    children[0]!.exit(1);
    await Promise.resolve();
    children[1]!.exit(1);
    await Promise.resolve();
    children[2]!.exit(1);
    await Promise.resolve();
    expect(delays).toEqual([10, 20]);
    expect(events.filter((event) => event.type === 'service.restarting')).toHaveLength(2);
    expect(events).toContainEqual({ type: 'service.failed', service: 'api', reason: 'exited with code 1 after 2 restarts' });
    expect(supervisor.snapshot()[0]).toMatchObject({ state: 'failed', restarts: 2 });
  });

  it('does not restart services that exit successfully under the on-failure policy', async () => {
    const { supervisor, children, events } = harness();
    await supervisor.start([{ ...api, restart: 'on-failure' }]);
    children[0]!.exit(0);
    await Promise.resolve();
    expect(events).toContainEqual({ type: 'service.exited', service: 'api', code: 0, signal: null });
    expect(supervisor.snapshot()[0]!.state).toBe('stopped');
  });

  it('never restarts a never-restart service', async () => {
    const { supervisor, children, events } = harness();
    await supervisor.start([{ ...api, restart: 'never' }]);
    children[0]!.exit(1);
    await Promise.resolve();
    expect(events.some((event) => event.type === 'service.restarting')).toBe(false);
    expect(supervisor.snapshot()[0]!.state).toBe('failed');
  });

  it('stops services in reverse order with SIGTERM then SIGKILL after the timeout', async () => {
    const { supervisor, children, delays, killOrder } = harness();
    await supervisor.start([
      { ...api, name: 'postgres', stopTimeoutMs: 5 },
      { ...api, name: 'api', stopTimeoutMs: 5 },
      { ...api, name: 'worker', stopTimeoutMs: 5 },
    ]);
    await supervisor.stop();
    expect(children.map((child) => child.signals[0])).toEqual(['SIGTERM', 'SIGTERM', 'SIGTERM']);
    // Reverse start order: worker (102) first, then api (101), then postgres (100).
    expect(killOrder.filter((pid, index) => killOrder.indexOf(pid) === index)).toEqual([102, 101, 100]);
    expect(delays).toEqual([5, 1000, 5, 1000, 5, 1000]);
    expect(children.every((child) => child.signals.includes('SIGKILL'))).toBe(true);
    expect(supervisor.snapshot().every((service) => service.state === 'stopped')).toBe(true);
  });

  it('does not kill a service that exits during the graceful stop window', async () => {
    const { supervisor, children } = harness();
    await supervisor.start([{ ...api, stopTimeoutMs: 5 }]);
    const stopping = supervisor.stop();
    children[0]!.exit(0, 'SIGTERM');
    await stopping;
    expect(children[0]!.signals).toEqual(['SIGTERM']);
  });

  it('rolls back already started services when a later service fails to start', async () => {
    const { supervisor, children } = harness();
    const failing: ServiceDefinition = {
      ...api,
      name: 'worker',
      healthCheck: async () => false,
      healthIntervalMs: 1,
      startupTimeoutMs: 1,
    };
    await expect(supervisor.start([{ ...api, name: 'postgres', stopTimeoutMs: 1 }, failing])).rejects.toThrow(/worker.*did not become ready/);
    expect(children[0]!.signals[0]).toBe('SIGTERM');
    expect(supervisor.snapshot().every((service) => service.state === 'stopped')).toBe(true);
  });

  it('is idempotent when stopped twice', async () => {
    const { supervisor, children } = harness();
    await supervisor.start([api]);
    await supervisor.stop();
    const signalsAfterFirstStop = children[0]!.signals.length;
    await supervisor.stop();
    expect(children[0]!.signals).toHaveLength(signalsAfterFirstStop);
    expect(children[0]!.signals[0]).toBe('SIGTERM');
  });
});
