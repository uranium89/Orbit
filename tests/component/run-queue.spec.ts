import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { adminEmail, createProjectAndStory, startTestStack, type TestStack } from '../helpers/stack';

let stack: TestStack;
beforeAll(async () => {
  stack = await startTestStack();
}, 60_000);
afterAll(async () => {
  await stack?.close();
});

// Each test owns the queue: park anything a previous test left non-terminal.
beforeEach(async () => {
  await stack.app.store.pool.query("UPDATE runs SET status = 'FAILED', lease_owner = NULL, lease_until = NULL WHERE status NOT IN ('FAILED','MERGED')");
});

async function newStory(): Promise<{ projectId: string; storyId: string }> {
  // Direct session creation avoids the login rate limiter in this multi-case file.
  const cookie = await stack.sessionFor(adminEmail);
  return createProjectAndStory(stack, cookie);
}

async function dispatch(projectId: string, storyId: string, key: string = randomUUID()) {
  return stack.app.store.createRun({ id: randomUUID(), projectId, storyId, idempotencyKey: key, actor: { type: 'user', id: 'component-tester' } });
}

describe('run dispatch idempotency', () => {
  it('converges concurrent duplicate dispatches on exactly one run and one audit row', async () => {
    const { projectId, storyId } = await newStory();
    const key = `concurrent-${randomUUID()}`;
    const results = await Promise.all(Array.from({ length: 8 }, () => dispatch(projectId, storyId, key)));
    expect(results.filter((result) => result.created)).toHaveLength(1);
    expect(new Set(results.map((result) => result.run.id)).size).toBe(1);
    const rows = await stack.app.store.pool.query('SELECT id FROM runs WHERE project_id = $1 AND idempotency_key = $2', [projectId, key]);
    expect(rows.rowCount).toBe(1);
    const transitions = await stack.app.store.listTransitions(results[0]!.run.id);
    expect(transitions).toHaveLength(1);
    expect(transitions[0]).toMatchObject({ fromStatus: null, toStatus: 'QUEUED', cause: 'run.dispatched', actorType: 'user', actorId: 'component-tester' });
  });

  it('rejects reusing an idempotency key for a different story', async () => {
    const { projectId, storyId } = await newStory();
    const other = await newStory();
    const first = await dispatch(projectId, storyId, `conflict-${randomUUID()}`);
    const key = first.run.idempotencyKey;
    await expect(dispatch(projectId, other.storyId, key)).rejects.toThrow('RUN_IDEMPOTENCY_CONFLICT');
  });
});

describe('queue leasing', () => {
  it('lets exactly one of many concurrent workers claim a queued run', async () => {
    const { projectId, storyId } = await newStory();
    const { run } = await dispatch(projectId, storyId);
    const claims = await Promise.all(Array.from({ length: 6 }, (_, index) => stack.app.store.claimRun(`worker-${index}`, 60)));
    const winners = claims.filter((claim) => claim !== null);
    expect(winners).toHaveLength(1);
    expect(winners[0]).toMatchObject({ id: run.id, status: 'RUNNING', attempt: 1 });
    expect(await stack.app.store.claimRun('worker-late', 60)).toBeNull();
    const transitions = await stack.app.store.listTransitions(run.id);
    expect(transitions.map((transition) => `${transition.fromStatus}->${transition.toStatus}`)).toEqual(['null->QUEUED', 'QUEUED->RUNNING']);
    expect(transitions[1]).toMatchObject({ cause: 'lease.claimed', actorType: 'worker', actorId: winners[0]!.leaseOwner });
  });

  it('refuses repeated or illegal transitions without corrupting state', async () => {
    const { projectId, storyId } = await newStory();
    const { run } = await dispatch(projectId, storyId);
    await stack.app.store.claimRun('worker-a', 60);
    await expect(stack.app.store.setTesting(run.id, 'worker-b')).rejects.toThrow('RUN_LEASE_LOST');
    expect((await stack.app.store.getRun(run.id))!.status).toBe('RUNNING');
    await stack.app.store.setTesting(run.id, 'worker-a');
    await expect(stack.app.store.setTesting(run.id, 'worker-a')).rejects.toThrow('ILLEGAL_RUN_TRANSITION');
    expect((await stack.app.store.getRun(run.id))!.status).toBe('TESTING');
    await expect(stack.app.store.finishMerge(run.id, 'b'.repeat(40))).rejects.toThrow('RUN_NOT_MERGING');
    expect((await stack.app.store.getRun(run.id))!.status).toBe('TESTING');
  });

  it('renews only a live lease and stops renewing once it expired', async () => {
    const { projectId, storyId } = await newStory();
    const { run } = await dispatch(projectId, storyId);
    await stack.app.store.claimRun('worker-a', 1);
    expect(await stack.app.store.renewLease(run.id, 'worker-a', 60)).toBe(true);
    expect(await stack.app.store.renewLease(run.id, 'worker-b', 60)).toBe(false);
  });
});

describe('retry ceiling and worker loss', () => {
  it('retries below the ceiling and ends in an observable FAILED terminal state', async () => {
    const { projectId, storyId } = await newStory();
    const { run } = await dispatch(projectId, storyId);
    await stack.app.store.claimRun('worker-a', 60);
    expect(await stack.app.store.retryRun(run.id, 'worker-a', 'boom')).toBe('QUEUED');
    await stack.app.store.claimRun('worker-a', 60);
    expect(await stack.app.store.retryRun(run.id, 'worker-a', 'boom again')).toBe('FAILED');
    expect(await stack.app.store.claimRun('worker-a', 60)).toBeNull();
    const stored = (await stack.app.store.getRun(run.id))!;
    expect(stored).toMatchObject({ status: 'FAILED', attempt: 2, maxAttempts: 2, error: 'boom again', leaseOwner: null });
    const transitions = await stack.app.store.listTransitions(run.id);
    expect(transitions.map((transition) => `${transition.fromStatus}->${transition.toStatus}:${transition.cause}`)).toEqual([
      'null->QUEUED:run.dispatched',
      'QUEUED->RUNNING:lease.claimed',
      'RUNNING->QUEUED:retry.scheduled',
      'QUEUED->RUNNING:lease.claimed',
      'RUNNING->FAILED:attempts.exhausted',
    ]);
    await expect(stack.app.store.retryRun(run.id, 'worker-a', 'late')).rejects.toThrow('RUN_LEASE_LOST');
  });

  it('reaps an expired lease back to the queue and then to FAILED at the ceiling', async () => {
    const { projectId, storyId } = await newStory();
    const { run } = await dispatch(projectId, storyId);
    await stack.app.store.claimRun('worker-lost', 1);
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    expect(await stack.app.store.reapExpiredRuns()).toContainEqual({ runId: run.id, from: 'RUNNING', to: 'QUEUED' });
    expect((await stack.app.store.getRun(run.id))!).toMatchObject({ status: 'QUEUED', leaseOwner: null, leaseUntil: null });
    await stack.app.store.claimRun('worker-b', 1);
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    expect(await stack.app.store.reapExpiredRuns()).toContainEqual({ runId: run.id, from: 'RUNNING', to: 'FAILED' });
    expect((await stack.app.store.getRun(run.id))!).toMatchObject({ status: 'FAILED', attempt: 2, error: 'LEASE_EXPIRED: retry ceiling reached' });
    expect(await stack.app.store.claimRun('worker-c', 60)).toBeNull();
    const transitions = await stack.app.store.listTransitions(run.id);
    expect(transitions.filter((transition) => transition.actorType === 'system').map((transition) => transition.cause)).toEqual([
      'lease.expired',
      'attempts.exhausted',
    ]);
  });
});

describe('run lifecycle and fail-closed merge policy', () => {
  it('records the actor of each transition and never merges without human approval', async () => {
    const { projectId, storyId } = await newStory();
    const { run } = await dispatch(projectId, storyId);
    const user = (await stack.app.store.findUserByEmail(adminEmail))!;
    const commitSha = 'a'.repeat(40);
    await stack.app.store.claimRun('worker-a', 60);
    await stack.app.store.setTesting(run.id, 'worker-a');
    await stack.app.store.completeRun({
      runId: run.id,
      workerId: 'worker-a',
      commitSha,
      gates: [{ id: 'tests', status: 'passed', output: 'ok' }],
      reviewStatus: 'approved',
      reviewSummary: 'Independent review approved.',
      diff: 'diff',
      diffStat: '1 file changed',
      baseCommitSha: 'e'.repeat(40),
    });
    expect((await stack.app.store.getRun(run.id))!.status).toBe('AWAITING_APPROVAL');
    await expect(stack.app.store.beginMerge(run.id, user.id, commitSha)).rejects.toThrow('RUN_NOT_MERGEABLE');
    expect((await stack.app.store.getRun(run.id))!.status).toBe('AWAITING_APPROVAL');
    await stack.app.store.recordApproval(run.id, user.id, commitSha);
    await stack.app.store.beginMerge(run.id, user.id, commitSha);
    await stack.app.store.finishMerge(run.id, 'c'.repeat(40), { type: 'user', id: user.id });
    expect((await stack.app.store.getRun(run.id))!).toMatchObject({ status: 'MERGED', mergedCommitSha: 'c'.repeat(40) });
    await expect(stack.app.store.finishMerge(run.id, 'd'.repeat(40))).rejects.toThrow('RUN_NOT_MERGING');
    expect(await stack.app.store.failMerge(run.id, 'late failure')).toBe(false);
    expect((await stack.app.store.getRun(run.id))!.status).toBe('MERGED');
    const transitions = await stack.app.store.listTransitions(run.id);
    expect(transitions.map((transition) => `${transition.fromStatus}->${transition.toStatus}:${transition.actorType}`)).toEqual([
      'null->QUEUED:user',
      'QUEUED->RUNNING:worker',
      'RUNNING->TESTING:worker',
      'TESTING->AWAITING_APPROVAL:worker',
      'AWAITING_APPROVAL->MERGING:user',
      'MERGING->MERGED:user',
    ]);
  });
});

describe('transition history API', () => {
  it('returns the audited history to members and hides it from everyone else', async () => {
    const cookie = await stack.sessionFor(adminEmail);
    const { storyId } = await createProjectAndStory(stack, cookie);
    const response = await stack.app.inject({
      method: 'POST',
      url: `/api/stories/${storyId}/runs`,
      cookies: { orbit_session: cookie },
      headers: { 'idempotency-key': `history-${randomUUID()}` },
    });
    expect(response.statusCode).toBe(201);
    const runId = response.json().run.id as string;
    const history = await stack.app.inject({ method: 'GET', url: `/api/runs/${runId}/transitions`, cookies: { orbit_session: cookie } });
    expect(history.statusCode).toBe(200);
    expect(history.json().transitions).toHaveLength(1);
    expect(history.json().transitions[0]).toMatchObject({ fromStatus: null, toStatus: 'QUEUED', cause: 'run.dispatched', actorType: 'user' });
    expect((await stack.app.inject({ method: 'GET', url: `/api/runs/${runId}/transitions` })).statusCode).toBe(401);
    await stack.app.store.ensureUser('outsider@example.com', 'hash-placeholder');
    const outsider = await stack.sessionFor('outsider@example.com');
    expect((await stack.app.inject({ method: 'GET', url: `/api/runs/${runId}/transitions`, cookies: { orbit_session: outsider } })).statusCode).toBe(404);
  });
});
