import { describe, expect, it } from 'vitest';

import {
  buildSupportBundle,
  DEFAULT_OBSERVABILITY_THRESHOLDS,
  evaluateAlerts,
  formatOperationalLog,
  secretValuesFromEnvironment,
  summarizeRuns,
  type RunSignal,
} from '../../packages/core/src/observability';

const now = new Date('2026-01-02T03:00:00.000Z');

function run(overrides: Partial<RunSignal> = {}): RunSignal {
  return {
    id: 'run-1',
    status: 'QUEUED',
    attempt: 1,
    maxAttempts: 3,
    createdAt: '2026-01-02T02:00:00.000Z',
    updatedAt: '2026-01-02T02:00:00.000Z',
    leaseOwner: null,
    leaseUntil: null,
    error: null,
    ...overrides,
  };
}

describe('run and worker health signals', () => {
  it('detects a stuck queue from the oldest queued run', () => {
    const queue = summarizeRuns([run(), run({ id: 'run-2', createdAt: '2026-01-02T02:55:00.000Z' })], { now });
    expect(queue.queued).toBe(2);
    expect(queue.oldestQueuedSeconds).toBe(3_600);

    const codes = evaluateAlerts({ now, queue, database: { ok: true, latencyMs: 5 }, disk: { freeBytes: 10_000_000_000 } }).map((alert) => alert.code);
    expect(codes).toContain('QUEUE_STUCK');
  });

  it('detects expired worker leases, retries and exhausted attempts', () => {
    const queue = summarizeRuns(
      [
        run({ id: 'running', status: 'RUNNING', leaseOwner: 'worker-a', leaseUntil: '2026-01-02T02:59:00.000Z' }),
        run({ id: 'retry', status: 'QUEUED', attempt: 2 }),
        run({ id: 'failed', status: 'FAILED', attempt: 3, error: 'provider request failed: 503' }),
      ],
      { now },
    );
    expect(queue.expiredLeases).toBe(1);
    expect(queue.retrying).toBe(1);
    expect(queue.attemptsExhausted).toBe(1);
    expect(queue.activeWorkers).toEqual([]);

    const codes = evaluateAlerts({ now, queue, database: { ok: true }, disk: { freeBytes: 10_000_000_000 } }).map((alert) => alert.code);
    expect(codes).toEqual(expect.arrayContaining(['RUN_LEASE_EXPIRED', 'WORKER_SILENT']));
  });

  it('counts recent provider failures by category', () => {
    const queue = summarizeRuns(
      [
        run({ id: 'a', status: 'FAILED', error: 'provider request failed: 503', updatedAt: '2026-01-02T02:50:00.000Z' }),
        run({ id: 'b', status: 'FAILED', error: 'network ECONNREFUSED', updatedAt: '2026-01-02T02:51:00.000Z' }),
        run({ id: 'c', status: 'FAILED', error: 'old failure', updatedAt: '2026-01-01T00:00:00.000Z' }),
      ],
      { now },
    );
    expect(queue.recentFailureCount).toBe(2);
    expect(queue.failuresByCategory.provider).toBe(2);

    const codes = evaluateAlerts(
      { now, queue, database: { ok: true }, disk: { freeBytes: 10_000_000_000 } },
      { ...DEFAULT_OBSERVABILITY_THRESHOLDS, repeatedFailureCount: 2 },
    ).map((alert) => alert.code);
    expect(codes).toContain('REPEATED_RUN_FAILURES');
  });

  it('alerts on database unavailability, slow database and low disk', () => {
    const codes = evaluateAlerts({
      now,
      database: { ok: false, error: 'connect ECONNREFUSED 127.0.0.1:5432' },
      disk: { path: '/data', freeBytes: 1024 },
    }).map((alert) => alert.code);
    expect(codes).toEqual(expect.arrayContaining(['DATABASE_UNAVAILABLE', 'LOW_DISK']));

    const slow = evaluateAlerts({ now, database: { ok: true, latencyMs: 5_000 }, disk: { freeBytes: 10_000_000_000 } }).map((alert) => alert.code);
    expect(slow).toContain('DATABASE_SLOW');
  });
});

describe('operational log lines', () => {
  it('emits one JSON line and redacts supplied secrets', () => {
    const line = formatOperationalLog({
      level: 'error',
      service: 'orbit-worker',
      event: 'run.failed',
      now,
      secrets: ['super-secret-value'],
      fields: { runId: 'run-1', error: 'provider rejected key super-secret-value', nested: { token: 'abc' } },
    });
    expect(line).not.toContain('\n');
    const parsed = JSON.parse(line);
    expect(parsed).toMatchObject({ level: 'error', service: 'orbit-worker', event: 'run.failed', runId: 'run-1', timestamp: now.toISOString() });
    expect(line).not.toContain('super-secret-value');
    expect(line).not.toContain('"token":"abc"');
  });

  it('collects credential values from explicit names and the database URL only', () => {
    const secrets = secretValuesFromEnvironment({
      DATABASE_URL: 'postgresql://orbit:database-password@db:5432/orbit',
      FPT_API_KEY: 'provider-key-value',
      ORBIT_FA_CREDENTIAL_ENV: 'FPT_API_KEY',
      ORBIT_ADMIN_PASSWORD: 'admin-password-value',
      ORBIT_HTTP_PORT: '8080',
    });
    expect(secrets).toEqual(expect.arrayContaining(['database-password', 'provider-key-value', 'admin-password-value']));
    expect(secrets).not.toContain('8080');
  });
});

describe('support bundle', () => {
  it('proves queue and worker state while excluding credentials and repository content', () => {
    const queue = summarizeRuns([run({ status: 'RUNNING', leaseOwner: 'worker-a', leaseUntil: '2026-01-02T03:10:00.000Z' })], { now });
    const bundle = buildSupportBundle(
      {
        generatedAt: now.toISOString(),
        appVersion: '0.1.0',
        database: { reachable: true, latencyMs: 4 },
        schema: { applied: ['001_initial.sql'], available: ['001_initial.sql', '002_project_members.sql'], compatibility: 'upgrade-required' },
        queue,
        failures: [
          {
            runId: 'run-1',
            category: 'provider',
            retryable: true,
            message: 'provider failed for postgresql://orbit:database-password@db:5432/orbit with key provider-key-value',
            updatedAt: now.toISOString(),
          },
        ],
        workers: [{ id: 'worker-a', activeRuns: 1, leaseUntil: '2026-01-02T03:10:00.000Z' }],
        disk: [{ path: '/data', freeBytes: 123_456 }],
        repositories: { count: 2 },
        backups: { count: 7, latestCreatedAt: '2026-01-02T01:00:00.000Z' },
        config: {
          deploymentProfile: 'production',
          agentMode: 'fa',
          outputMode: 'json',
          credentialNames: ['FPT_API_KEY'],
          cookieSecure: true,
          trustProxy: true,
        },
      },
      ['database-password', 'provider-key-value'],
    );

    const serialized = JSON.stringify(bundle);
    expect(serialized).not.toContain('database-password');
    expect(serialized).not.toContain('provider-key-value');
    expect(serialized).not.toContain('postgresql://');
    expect(serialized).not.toContain('diff --git');
    expect(bundle).toMatchObject({ format: 'orbit-support-bundle', formatVersion: 1, repositories: { count: 2 }, backups: { count: 7 } });
    expect(bundle.queue.running).toBe(1);
    expect(bundle.workers[0]).toMatchObject({ id: 'worker-a', activeRuns: 1 });
  });
});
