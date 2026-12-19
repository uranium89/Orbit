import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { FakeAgentAdapter } from '../../apps/worker/src/agent';
import { runWorkerOnce } from '../../apps/worker/src/worker';
import { branchHead, git } from '../../packages/database/src/git';
import { adminEmail, createProjectAndStory, startTestStack, type TestStack } from '../helpers/stack';

let stack: TestStack;
beforeAll(async () => {
  stack = await startTestStack();
}, 60_000);
afterAll(async () => {
  await stack?.close();
});

/** Drives a real run through the fake agent and gates until it awaits a human. */
async function readyRun() {
  const cookie = await stack.sessionFor(adminEmail);
  const { projectId, storyId } = await createProjectAndStory(stack, cookie);
  const { run } = await stack.app.store.createRun({
    id: randomUUID(),
    projectId,
    storyId,
    idempotencyKey: randomUUID(),
    actor: { type: 'user', id: 'functional-tester' },
  });
  expect(await runWorkerOnce(stack.app.store, new FakeAgentAdapter(), `worker-${run.id.slice(0, 8)}`, 30_000, 60)).toBe(true);
  const stored = (await stack.app.store.getRun(run.id))!;
  expect(stored.status).toBe('AWAITING_APPROVAL');
  expect(stored.commitSha).toMatch(/^[0-9a-f]{40}$/);
  expect(stored.baseCommitSha).toMatch(/^[0-9a-f]{40}$/);
  const user = (await stack.app.store.findUserByEmail(adminEmail))!;
  const project = (await stack.app.store.getProject(projectId, user.id))!;
  return { cookie, run: stored, project, user };
}

describe('human-approved merge and push', () => {
  it('merges and pushes exactly the approved commit, recording the resulting commit', async () => {
    const { cookie, run, project, user } = await readyRun();
    const commitSha = run.commitSha!;

    const approval = await stack.app.inject({
      method: 'POST',
      url: `/api/runs/${run.id}/approval`,
      cookies: { orbit_session: cookie },
      payload: { commitSha },
    });
    expect(approval.statusCode).toBe(200);
    expect(approval.json().run.humanApproval).toMatchObject({ userId: user.id });

    const merge = await stack.app.inject({ method: 'POST', url: `/api/runs/${run.id}/merge`, cookies: { orbit_session: cookie }, payload: { commitSha } });
    expect(merge.statusCode).toBe(200);
    const merged = merge.json().run;
    expect(merged).toMatchObject({ id: run.id, status: 'MERGED' });
    expect(merged.mergedCommitSha).toMatch(/^[0-9a-f]{40}$/);

    // The real bare repository moved, contains the approved commit, and matches the recorded merge commit.
    expect(await branchHead(project.repositoryPath, 'main')).toBe(merged.mergedCommitSha);
    await expect(git(['--git-dir', project.repositoryPath, 'merge-base', '--is-ancestor', commitSha, 'main'])).resolves.toBe('');

    const events = (await stack.app.store.listEvents(run.id)).map((event) => event.type);
    expect(events).toEqual(expect.arrayContaining(['human.approved', 'merge.started', 'merge.completed']));
    const transitions = await stack.app.store.listTransitions(run.id);
    expect(transitions.map((transition) => `${transition.fromStatus}->${transition.toStatus}:${transition.actorType}`)).toEqual(
      expect.arrayContaining(['AWAITING_APPROVAL->MERGING:user', 'MERGING->MERGED:user']),
    );
    expect((await stack.app.store.getRun(run.id))!).toMatchObject({ status: 'MERGED', mergedCommitSha: merged.mergedCommitSha });
  });

  it('denies a merge before any human approval and audits the denial', async () => {
    const { cookie, run } = await readyRun();
    const merge = await stack.app.inject({
      method: 'POST',
      url: `/api/runs/${run.id}/merge`,
      cookies: { orbit_session: cookie },
      payload: { commitSha: run.commitSha },
    });
    expect(merge.statusCode).toBe(409);
    expect(merge.json().error.code).toBe('RUN_NOT_MERGEABLE');

    const denial = (await stack.app.store.listEvents(run.id)).find((event) => event.type === 'merge.denied');
    expect(denial?.payload).toMatchObject({ reason: 'RUN_NOT_MERGEABLE', commitSha: run.commitSha });
    expect((await stack.app.store.getRun(run.id))!.status).toBe('AWAITING_APPROVAL');
  });

  it('denies an approval that names a different commit and audits the denial', async () => {
    const { cookie, run } = await readyRun();
    const forged = 'f'.repeat(40);
    const approval = await stack.app.inject({
      method: 'POST',
      url: `/api/runs/${run.id}/approval`,
      cookies: { orbit_session: cookie },
      payload: { commitSha: forged },
    });
    expect(approval.statusCode).toBe(409);
    expect(approval.json().error.code).toBe('STALE_APPROVAL');
    const denial = (await stack.app.store.listEvents(run.id)).find((event) => event.type === 'approval.denied');
    expect(denial?.payload).toMatchObject({ reason: 'STALE_APPROVAL', commitSha: forged });
    expect((await stack.app.store.getRun(run.id))!.humanApproval).toBeNull();
  });
});
