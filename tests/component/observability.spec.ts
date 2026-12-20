import { randomUUID } from 'node:crypto';
import { chmod, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { OrbitStore } from '../../packages/database/src/index';
import { collectOperationalStatus, writeSupportBundle } from '../../packages/database/src/observability';
import { createProjectAndStory, startTestStack, type TestStack } from '../helpers/stack';

let stack: TestStack;
let cookie: string;

beforeAll(async () => {
  stack = await startTestStack();
  cookie = await stack.login();
}, 120_000);

afterAll(async () => {
  await stack?.close();
});

async function newRun(key: string) {
  const { projectId, storyId } = await createProjectAndStory(stack, cookie);
  const created = await stack.app.store.createRun({ id: randomUUID(), projectId, storyId, idempotencyKey: `${key}-${randomUUID()}` });
  return created.run;
}

describe('operational failure injection and recovery', () => {
  it('detects database loss and recovers when the database is reachable again', async () => {
    const unavailable = new OrbitStore('postgresql://orbit:wrong-credential@127.0.0.1:1/orbit_test');
    try {
      const lost = await collectOperationalStatus(unavailable, { diskPaths: [], now: new Date('2026-01-02T03:00:00.000Z') });
      expect(lost.database.reachable).toBe(false);
      expect(lost.alerts.map((alert) => alert.code)).toContain('DATABASE_UNAVAILABLE');
      expect(JSON.stringify(lost)).not.toContain('wrong-credential');
    } finally {
      await unavailable.close();
    }

    const recovered = await collectOperationalStatus(stack.app.store, { diskPaths: [] });
    expect(recovered.database.reachable).toBe(true);
    expect(recovered.alerts.map((alert) => alert.code)).not.toContain('DATABASE_UNAVAILABLE');
  }, 60_000);

  it('detects a lost worker lease, reaps it, and lets another worker claim the run', async () => {
    const run = await newRun('worker-loss');
    const claimed = await stack.app.store.claimRun('lost-worker', 1);
    expect(claimed?.id).toBe(run.id);

    await new Promise((resolve) => setTimeout(resolve, 1_200));
    const before = await collectOperationalStatus(stack.app.store, { diskPaths: [] });
    expect(before.queue.expiredLeases).toBeGreaterThanOrEqual(1);
    expect(before.alerts.map((alert) => alert.code)).toEqual(expect.arrayContaining(['RUN_LEASE_EXPIRED', 'WORKER_SILENT']));

    const reaped = await stack.app.store.reapExpiredRuns(10, 'test-reaper');
    expect(reaped.map((transition) => transition.runId)).toContain(run.id);
    const after = await collectOperationalStatus(stack.app.store, { diskPaths: [] });
    expect(after.queue.expiredLeases).toBe(0);

    const recovered = await stack.app.store.claimRun('recovery-worker', 60);
    expect(recovered?.id).toBe(run.id);
  }, 60_000);

  it('keeps a provider failure retryable, surfaces it, and recovers the run', async () => {
    const run = await newRun('provider-failure');
    const claimed = await stack.app.store.claimRun('provider-worker', 60);
    expect(claimed?.id).toBe(run.id);
    await stack.app.store.setTesting(run.id, 'provider-worker');
    const next = await stack.app.store.retryRun(run.id, 'provider-worker', 'provider request failed: 503 Service Unavailable', { retryable: true });
    expect(next).toBe('QUEUED');

    const summary = await collectOperationalStatus(stack.app.store, { diskPaths: [], failureWindowSeconds: 3_600 });
    expect(summary.queue.retrying).toBeGreaterThanOrEqual(1);
    expect(summary.queue.failuresByCategory.provider).toBeGreaterThanOrEqual(1);

    const recovered = await stack.app.store.claimRun('provider-recovery', 60);
    expect(recovered?.id).toBe(run.id);
  }, 60_000);

  it('raises a low-disk alert before writes fail and clears it after space is available', async () => {
    const low = await collectOperationalStatus(stack.app.store, { diskPaths: ['/simulated-data'], freeBytes: async () => 1_024 });
    expect(low.disk[0]).toMatchObject({ path: '/simulated-data', freeBytes: 1_024 });
    expect(low.alerts.map((alert) => alert.code)).toContain('LOW_DISK');

    const healthy = await collectOperationalStatus(stack.app.store, { diskPaths: ['/simulated-data'], freeBytes: async () => 10_000_000_000 });
    expect(healthy.alerts.map((alert) => alert.code)).not.toContain('LOW_DISK');
  }, 30_000);

  it('writes an owner-only support bundle that proves state without credentials or repository content', async () => {
    const outputDir = await mkdtemp(join(tmpdir(), 'orbit-support-test-'));
    try {
      // Simulate a pre-existing support volume with permissive modes.
      await chmod(outputDir, 0o755);
      const result = await writeSupportBundle(stack.app.store, {
        outputDir,
        diskPaths: [outputDir],
        repositoryRoot: stack.repositoryRoot,
        backupRoot: outputDir,
        secrets: ['integration-only', stack.config.databaseUrl, 'integration-test-password'],
        config: {
          deploymentProfile: 'development',
          agentMode: 'fake',
          credentialNames: ['FPT_API_KEY'],
          cookieSecure: false,
          trustProxy: false,
        },
      });
      const raw = await readFile(result.path, 'utf8');
      expect(raw).not.toContain('integration-only');
      expect(raw).not.toContain(stack.config.databaseUrl);
      expect(raw).not.toContain('integration-test-password');
      expect(raw).not.toContain('Deliver a testable change');
      expect(result.bundle.database.reachable).toBe(true);
      expect(result.bundle.queue.total).toBeGreaterThanOrEqual(2);
      expect(result.bundle.repositories.count).toBeGreaterThanOrEqual(1);
      expect((await stat(result.path)).mode & 0o777).toBe(0o600);
      expect((await stat(outputDir)).mode & 0o777).toBe(0o700);
    } finally {
      await rm(outputDir, { recursive: true, force: true });
    }
  }, 60_000);
});
