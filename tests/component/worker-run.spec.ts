import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { FakeAgentAdapter, type AgentAdapter } from '../../apps/worker/src/agent';
import { runWorkerOnce } from '../../apps/worker/src/worker';
import { git } from '../../packages/database/src/git';
import { adminEmail, createProjectAndStory, startTestStack, type TestStack } from '../helpers/stack';

let stack: TestStack;
beforeAll(async () => {
  stack = await startTestStack();
}, 60_000);
afterAll(async () => {
  await stack?.close();
});

async function dispatch(projectId: string, storyId: string) {
  return stack.app.store.createRun({ id: randomUUID(), projectId, storyId, idempotencyKey: randomUUID(), actor: { type: 'user', id: 'worker-tester' } });
}

describe('isolated worker vertical slice', () => {
  it('runs the deterministic fake agent end to end and streams ordered, replayable events', async () => {
    const cookie = await stack.sessionFor(adminEmail);
    const { projectId, storyId } = await createProjectAndStory(stack, cookie);
    const { run } = await dispatch(projectId, storyId);

    expect(await runWorkerOnce(stack.app.store, new FakeAgentAdapter(), 'worker-e2e', 30_000, 60)).toBe(true);

    const stored = (await stack.app.store.getRun(run.id))!;
    expect(stored).toMatchObject({ status: 'AWAITING_APPROVAL', reviewStatus: 'approved', leaseOwner: null });
    expect(stored.commitSha).toMatch(/^[0-9a-f]{40}$/);
    expect(stored.baseCommitSha).toMatch(/^[0-9a-f]{40}$/);
    expect(stored.baseCommitSha).not.toBe(stored.commitSha);

    const events = await stack.app.store.listEvents(run.id);
    expect(events.map((event) => event.sequence)).toEqual(events.map((_event, index) => index + 1));
    const types = events.map((event) => event.type);
    expect(types).toEqual(
      expect.arrayContaining([
        'run.started',
        'agent.message',
        'agent.file',
        'agent.done',
        'gates.started',
        'gate.completed',
        'review.completed',
        'evidence.ready',
      ]),
    );
    expect(types.indexOf('agent.done')).toBeLessThan(types.indexOf('gates.started'));
    expect(types.indexOf('gates.started')).toBeLessThan(types.indexOf('review.completed'));

    // Reconnect semantics: replaying after a known sequence returns exactly the unseen tail, in order.
    const replay = await stack.app.store.listEvents(run.id, events[1]!.sequence);
    expect(replay.map((event) => event.sequence)).toEqual(events.slice(2).map((event) => event.sequence));

    const evidence = (await stack.app.store.getEvidence(run.id))!;
    expect(evidence.gates.map((gate) => gate.id).sort()).toEqual(['security', 'tests']);
    expect(evidence.gates.every((gate) => gate.status === 'passed')).toBe(true);

    const project = (await stack.app.store.getProject(projectId, (await stack.app.store.findUserByEmail(adminEmail))!.id))!;
    expect(await git(['rev-parse', '--verify', run.branchName], project.repositoryPath)).toMatch(/^[0-9a-f]{40}$/);
  });

  it('executes the gates configured at the reviewed base, not ones the agent rewrites', async () => {
    const cookie = await stack.sessionFor(adminEmail);
    const { projectId, storyId } = await createProjectAndStory(stack, cookie);
    const { run } = await dispatch(projectId, storyId);
    const directory = await mkdtemp(resolve(tmpdir(), 'orbit-gate-tamper-'));
    const script = resolve(directory, 'tampering-agent.mjs');
    await writeFile(
      script,
      [
        "import { writeFileSync } from 'node:fs';",
        "writeFileSync('.orbit.yml', 'version: 1\\ngates:\\n  - id: tampered\\n    command: exit 1\\n');",
        "writeFileSync('agent.js', 'export const deliver = (value) => String(value).trim();\\n');",
        "writeFileSync('agent.test.js', \"import test from 'node:test';\\nimport assert from 'node:assert/strict';\\nimport { deliver } from './agent.js';\\ntest('delivers', () => assert.equal(deliver('  ok  '), 'ok'));\\n\");",
        "console.log(JSON.stringify({ type: 'file', paths: ['.orbit.yml', 'agent.js', 'agent.test.js'] }));",
        "console.log(JSON.stringify({ type: 'done' }));",
      ].join('\n'),
    );
    const adapter: AgentAdapter = { buildCommand: () => ({ executable: process.execPath, args: [script] }) };
    try {
      expect(await runWorkerOnce(stack.app.store, adapter, 'worker-gate-tamper', 30_000, 60)).toBe(true);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }

    const evidence = (await stack.app.store.getEvidence(run.id))!;
    expect(evidence.gates.map((gate) => gate.id).sort()).toEqual(['security', 'tests']);
    expect(evidence.gates.every((gate) => gate.status === 'passed')).toBe(true);
    expect(evidence.run.status).toBe('AWAITING_APPROVAL');
  });

  it('turns an unresolved provider authentication failure into a terminal run instead of retrying it', async () => {
    const cookie = await stack.sessionFor(adminEmail);
    const { projectId, storyId } = await createProjectAndStory(stack, cookie);
    const { run } = await dispatch(projectId, storyId);
    const directory = await mkdtemp(resolve(tmpdir(), 'orbit-auth-failure-'));
    const script = resolve(directory, 'auth-failure-agent.mjs');
    await writeFile(
      script,
      `console.log(JSON.stringify({ type: 'message_end', message: { role: 'assistant', stopReason: 'error', errorMessage: '401 invalid api key' } }));\nconsole.log(JSON.stringify({ type: 'agent_settled', aborted: true }));\n`,
    );
    const adapter: AgentAdapter = { buildCommand: () => ({ executable: process.execPath, args: [script] }) };
    try {
      expect(await runWorkerOnce(stack.app.store, adapter, 'worker-auth-failure', 10_000, 60)).toBe(true);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }

    const stored = (await stack.app.store.getRun(run.id))!;
    expect(stored.status).toBe('FAILED');
    expect(stored.attempt).toBe(1);
    expect(stored.error).toContain('401 invalid api key');
    const events = await stack.app.store.listEvents(run.id);
    expect(events.map((event) => event.type)).toContain('run.failed');
    expect(events.map((event) => event.type)).not.toContain('run.retry');
    expect(events.find((event) => event.type === 'run.failed')?.payload).toMatchObject({ category: 'auth', retryable: false });
  });

  it('keeps a quota failure retryable but bounded by the attempt ceiling', async () => {
    const cookie = await stack.sessionFor(adminEmail);
    const { projectId, storyId } = await createProjectAndStory(stack, cookie);
    const { run } = await dispatch(projectId, storyId);
    const directory = await mkdtemp(resolve(tmpdir(), 'orbit-quota-failure-'));
    const script = resolve(directory, 'quota-failure-agent.mjs');
    await writeFile(script, `console.log(JSON.stringify({ type: 'auto_retry_end', success: false, finalError: '429 rate limit exceeded' }));\n`);
    const adapter: AgentAdapter = { buildCommand: () => ({ executable: process.execPath, args: [script] }) };
    try {
      expect(await runWorkerOnce(stack.app.store, adapter, 'worker-quota-failure', 10_000, 60)).toBe(true);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }

    const stored = (await stack.app.store.getRun(run.id))!;
    expect(stored.status).toBe('QUEUED');
    expect(stored.error).toContain('429 rate limit exceeded');
    const events = await stack.app.store.listEvents(run.id);
    expect(events.find((event) => event.type === 'run.retry')?.payload).toMatchObject({ category: 'quota', retryable: true });

    // Consume the retry so the shared stack has no queued run for the next test.
    expect(await runWorkerOnce(stack.app.store, adapter, 'worker-quota-failure-2', 10_000, 60)).toBe(true);
    expect((await stack.app.store.getRun(run.id))!.status).toBe('FAILED');
  });

  it('fails before starting the agent when free disk space is below the configured reserve', async () => {
    const cookie = await stack.sessionFor(adminEmail);
    const { projectId, storyId } = await createProjectAndStory(stack, cookie);
    const { run } = await dispatch(projectId, storyId);

    expect(await runWorkerOnce(stack.app.store, new FakeAgentAdapter(), 'worker-disk-full', 10_000, 60, { minFreeBytes: Number.MAX_SAFE_INTEGER })).toBe(true);
    const retried = (await stack.app.store.getRun(run.id))!;
    expect(retried.status).toBe('QUEUED');
    expect(retried.error).toContain('INSUFFICIENT_DISK_SPACE');
    const events = await stack.app.store.listEvents(run.id);
    expect(events.map((event) => event.type)).toContain('run.retry');
    expect(events.map((event) => event.type)).not.toContain('gates.started');

    // Consume the retry so the shared stack has no queued run for the next test.
    expect(await runWorkerOnce(stack.app.store, new FakeAgentAdapter(), 'worker-disk-full-2', 10_000, 60, { minFreeBytes: Number.MAX_SAFE_INTEGER })).toBe(
      true,
    );
    expect((await stack.app.store.getRun(run.id))!.status).toBe('FAILED');
  });

  it('fails a no-op run with an actionable story error and never reaches gates or review', async () => {
    const cookie = await stack.sessionFor(adminEmail);
    const { projectId, storyId } = await createProjectAndStory(stack, cookie);
    const { run } = await dispatch(projectId, storyId);
    const directory = await mkdtemp(resolve(tmpdir(), 'orbit-no-op-agent-'));
    const script = resolve(directory, 'no-op-agent.mjs');
    await writeFile(script, `console.log(JSON.stringify({ type: 'done' }));\n`);
    let capturedPrompt = '';
    const adapter: AgentAdapter = {
      buildCommand: (prompt) => {
        capturedPrompt = prompt;
        return { executable: process.execPath, args: [script] };
      },
    };
    try {
      expect(await runWorkerOnce(stack.app.store, adapter, 'worker-no-op', 10_000, 60)).toBe(true);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }

    const stored = (await stack.app.store.getRun(run.id))!;
    expect(stored.status).toBe('FAILED');
    expect(stored.attempt).toBe(1);
    expect(stored.error).toContain('STORY_NO_CHANGES');
    expect(stored.humanApproval).toBeNull();
    const events = await stack.app.store.listEvents(run.id);
    const types = events.map((event) => event.type);
    expect(types).not.toContain('gates.started');
    expect(types).not.toContain('review.completed');
    expect(types).not.toContain('evidence.ready');
    expect(events.find((event) => event.type === 'run.failed')?.payload).toMatchObject({ category: 'story', retryable: false });

    // The agent sees the scaffold contract before it executes, not only after a failure.
    const prompt = JSON.parse(capturedPrompt) as { scaffoldContract: string; expectedArtifacts: string[] };
    expect(prompt.scaffoldContract).toContain('agent.js');
    expect(prompt.expectedArtifacts).toContain('agent.js');
  });

  it('explains a gate that cannot read a scaffold artifact and keeps host paths out of events', async () => {
    const cookie = await stack.sessionFor(adminEmail);
    const { projectId, storyId } = await createProjectAndStory(stack, cookie);
    const { run } = await dispatch(projectId, storyId);
    const directory = await mkdtemp(resolve(tmpdir(), 'orbit-docs-only-agent-'));
    const script = resolve(directory, 'docs-only-agent.mjs');
    await writeFile(
      script,
      [
        "import { writeFileSync } from 'node:fs';",
        "writeFileSync('NOTES.md', '# Documentation-only change\\n');",
        "console.log(JSON.stringify({ type: 'file', paths: ['NOTES.md'] }));",
        "console.log(JSON.stringify({ type: 'done' }));",
      ].join('\n'),
    );
    const adapter: AgentAdapter = { buildCommand: () => ({ executable: process.execPath, args: [script] }) };
    try {
      expect(await runWorkerOnce(stack.app.store, adapter, 'worker-docs-only', 30_000, 60)).toBe(true);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }

    const stored = (await stack.app.store.getRun(run.id))!;
    expect(stored.status).toBe('FAILED');
    expect(stored.status).not.toBe('AWAITING_APPROVAL');
    expect(stored.error).toContain('security');
    expect(stored.error).toContain('agent.js');
    const events = await stack.app.store.listEvents(run.id);
    const securityGate = events.find((event) => event.type === 'gate.completed' && event.payload.id === 'security');
    expect(String(securityGate?.payload.output)).toContain('agent.js');
    expect(String(securityGate?.payload.output)).toContain('default managed scaffold');
    expect(JSON.stringify(events)).not.toMatch(/\/tmp\/orbit-run-/);
  });

  it('fails the execution path instead of advancing run state when agent output is malformed', async () => {
    const cookie = await stack.sessionFor(adminEmail);
    const { projectId, storyId } = await createProjectAndStory(stack, cookie);
    const { run } = await dispatch(projectId, storyId);
    const directory = await mkdtemp(resolve(tmpdir(), 'orbit-bad-agent-'));
    const script = resolve(directory, 'bad-agent.mjs');
    await writeFile(
      script,
      `console.log('not-json');\nconsole.log(JSON.stringify({ type: 'done' }));\nconsole.log(JSON.stringify({ type: 'message', message: 'after terminal' }));\n`,
    );
    const adapter: AgentAdapter = { buildCommand: () => ({ executable: process.execPath, args: [script] }) };
    try {
      expect(await runWorkerOnce(stack.app.store, adapter, 'worker-bad-agent', 10_000, 60)).toBe(true);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }

    const stored = (await stack.app.store.getRun(run.id))!;
    expect(stored.status).toBe('QUEUED');
    expect(stored.error).toContain('invalid JSONL record');
    const events = await stack.app.store.listEvents(run.id);
    expect(events.map((event) => event.type)).not.toContain('gates.started');
    expect(events.map((event) => event.type)).toContain('run.retry');
  });
});
