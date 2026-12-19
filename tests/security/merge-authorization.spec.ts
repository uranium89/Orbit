import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { hashPassword } from '../../apps/api/src/auth/password';
import { FakeAgentAdapter } from '../../apps/worker/src/agent';
import { runWorkerOnce } from '../../apps/worker/src/worker';
import { branchHead, gitEnvironment } from '../../packages/database/src/git';
import { adminEmail, commitRepositoryFile, createProjectAndStory, startTestStack, type TestStack } from '../helpers/stack';

let stack: TestStack;
beforeAll(async () => {
  stack = await startTestStack();
}, 60_000);
afterAll(async () => {
  await stack?.close();
});

async function readyRun() {
  const cookie = await stack.sessionFor(adminEmail);
  const { projectId, storyId } = await createProjectAndStory(stack, cookie);
  const { run } = await stack.app.store.createRun({
    id: randomUUID(),
    projectId,
    storyId,
    idempotencyKey: randomUUID(),
    actor: { type: 'user', id: 'security-tester' },
  });
  expect(await runWorkerOnce(stack.app.store, new FakeAgentAdapter(), `worker-${run.id.slice(0, 8)}`, 30_000, 60)).toBe(true);
  const stored = (await stack.app.store.getRun(run.id))!;
  expect(stored.status).toBe('AWAITING_APPROVAL');
  const user = (await stack.app.store.findUserByEmail(adminEmail))!;
  const project = (await stack.app.store.getProject(projectId, user.id))!;
  return { cookie, run: stored, project, user };
}

async function approve(cookie: string, runId: string, commitSha: string) {
  return stack.app.inject({ method: 'POST', url: `/api/runs/${runId}/approval`, cookies: { orbit_session: cookie }, payload: { commitSha } });
}

async function merge(cookie: string, runId: string, commitSha: string) {
  return stack.app.inject({ method: 'POST', url: `/api/runs/${runId}/merge`, cookies: { orbit_session: cookie }, payload: { commitSha } });
}

describe('merge authorization security', () => {
  it('never records a human approval before gates and independent review pass', async () => {
    const { cookie, run } = await readyRun();
    await stack.app.store.pool.query("UPDATE runs SET review_status = 'pending' WHERE id = $1", [run.id]);
    const response = await approve(cookie, run.id, run.commitSha!);
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('RUN_NOT_MERGEABLE');
    const denial = (await stack.app.store.listEvents(run.id)).find((event) => event.type === 'approval.denied');
    expect(denial?.payload).toMatchObject({ reason: 'RUN_NOT_MERGEABLE' });
    expect((await stack.app.store.getRun(run.id))!.humanApproval).toBeNull();
  });

  it("does not let one member use another member's approval", async () => {
    const { cookie, run, project } = await readyRun();
    expect((await approve(cookie, run.id, run.commitSha!)).statusCode).toBe(200);

    await stack.app.store.ensureUser('merge-member@example.com', await hashPassword('member-test-password'));
    const member = (await stack.app.store.findUserByEmail('merge-member@example.com'))!;
    await stack.app.store.addProjectMember(project.id, member.id);
    const memberCookie = await stack.sessionFor('merge-member@example.com');

    const response = await merge(memberCookie, run.id, run.commitSha!);
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('RUN_NOT_MERGEABLE');
    const denial = (await stack.app.store.listEvents(run.id)).find((event) => event.type === 'merge.denied');
    expect(denial?.payload).toMatchObject({ reason: 'RUN_NOT_MERGEABLE', userId: member.id });
    expect((await stack.app.store.getRun(run.id))!.status).toBe('AWAITING_APPROVAL');
  });

  it('rejects a stale diff when the base branch moved after the review', async () => {
    const { cookie, run, project } = await readyRun();
    expect((await approve(cookie, run.id, run.commitSha!)).statusCode).toBe(200);
    await commitRepositoryFile(project.repositoryPath, 'late-main-change.txt', 'main moved after review\n', 'main');

    const response = await merge(cookie, run.id, run.commitSha!);
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('STALE_DIFF');
    const denial = (await stack.app.store.listEvents(run.id)).find((event) => event.type === 'merge.denied');
    expect(denial?.payload).toMatchObject({ reason: 'STALE_DIFF' });
    expect((await stack.app.store.getRun(run.id))!.status).toBe('AWAITING_APPROVAL');
  });

  it('fails safely without pushing when the run branch was rewritten after approval', async () => {
    const { cookie, run, project } = await readyRun();
    expect((await approve(cookie, run.id, run.commitSha!)).statusCode).toBe(200);
    const mainBefore = await branchHead(project.repositoryPath, 'main');
    await commitRepositoryFile(project.repositoryPath, 'rewritten.txt', 'rewritten after approval\n', `run/${run.id}`);

    const response = await merge(cookie, run.id, run.commitSha!);
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('STALE_APPROVAL');
    expect(await branchHead(project.repositoryPath, 'main')).toBe(mainBefore);
    const stored = (await stack.app.store.getRun(run.id))!;
    expect(stored.status).toBe('FAILED');
    expect(stored.error).toContain('STALE_APPROVAL');
    const events = (await stack.app.store.listEvents(run.id)).map((event) => event.type);
    expect(events).toContain('merge.failed');
    expect(events).not.toContain('merge.completed');
  });

  it('gives git children only the non-interactive environment, never ambient credentials', () => {
    const environment = gitEnvironment({
      PATH: '/usr/bin',
      HOME: '/home/developer',
      DATABASE_URL: 'postgresql://orbit:database-password@db:5432/orbit',
      GH_TOKEN: 'ambient-github-credential',
      GIT_ASKPASS: '/tmp/evil-askpass',
      SSH_AUTH_SOCK: '/tmp/agent.sock',
    });
    expect(environment).toMatchObject({
      PATH: '/usr/bin',
      HOME: '/home/developer',
      GIT_TERMINAL_PROMPT: '0',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
    });
    expect(Object.keys(environment).sort()).toEqual([
      'GIT_ASKPASS',
      'GIT_CONFIG_GLOBAL',
      'GIT_CONFIG_NOSYSTEM',
      'GIT_TERMINAL_PROMPT',
      'HOME',
      'PATH',
      'SSH_ASKPASS',
    ]);
    const serialized = JSON.stringify(environment);
    expect(serialized).not.toContain('database-password');
    expect(serialized).not.toContain('ambient-github-credential');
    expect(serialized).not.toContain('/tmp/evil-askpass');
    expect(serialized).not.toContain('/tmp/agent.sock');
  });
});
