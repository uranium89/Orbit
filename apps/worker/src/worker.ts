import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { parseOrbitConfig } from '@orbit/contracts';
import { redact, redactText, reviewEvidence, type QualityGate } from '@orbit/core';
import { git, OrbitStore, type ClaimedRun } from '@orbit/database';

import type { AgentAdapter } from './agent.ts';
import { executeAgent } from './agent.ts';
import { runGate } from './process.ts';

function secretValues(): string[] {
  const secrets: string[] = [];
  for (const [key, value] of Object.entries(process.env)) {
    if (value && /(?:PASSWORD|SECRET|TOKEN|API_KEY)/.test(key)) secrets.push(value);
  }
  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl) {
    try {
      const password = new URL(databaseUrl).password;
      if (password) secrets.push(decodeURIComponent(password));
    } catch { /* Configuration validation reports malformed URLs. */ }
  }
  return secrets;
}

async function executeClaim(store: OrbitStore, adapter: AgentAdapter, run: ClaimedRun, workerId: string, timeoutMs: number, leaseSeconds: number): Promise<void> {
  const workspace = await mkdtemp(resolve(tmpdir(), 'orbit-run-'));
  const secrets = secretValues();
  try {
    await git(['clone', '--no-local', run.repositoryPath, workspace]);
    await git(['checkout', '-b', run.branchName], workspace);
    await git(['config', 'user.email', 'orbit-agent@localhost'], workspace);
    await git(['config', 'user.name', 'Orbit agent'], workspace);
    await store.renewLease(run.id, workerId, leaseSeconds);
    const result = await executeAgent(adapter, {
      cwd: workspace,
      prompt: JSON.stringify({ title: run.storyTitle, refinedStory: run.refinedStory }),
      timeoutMs,
      runId: run.id,
    });
    for (const record of result.records) {
      await store.appendEvent(run.id, `agent.${record.type}`, redact(record, secrets) as Record<string, unknown>);
    }
    if (result.stderr) await store.appendEvent(run.id, 'agent.stderr', { message: redactText(result.stderr, secrets) });
    if (result.errors.length > 0) throw new Error(`Agent emitted ${result.errors.length} invalid JSONL record(s)`);
    if (result.exitCode !== 0) throw new Error(`Agent exited with code ${result.exitCode ?? 'timeout'}`);

    await store.setTesting(run.id, workerId);
    await store.appendEvent(run.id, 'gates.started', {});
    const config = parseOrbitConfig(await readFile(resolve(workspace, '.orbit.yml'), 'utf8'));
    const gates: (QualityGate & { output: string })[] = [];
    for (const gate of config.gates) {
      await store.renewLease(run.id, workerId, leaseSeconds);
      const result = await runGate(gate.command, workspace, gate.timeoutMs);
      const output = redactText(result.output, secrets);
      gates.push({ id: gate.id, status: result.code === 0 ? 'passed' : 'failed', output });
      await store.appendEvent(run.id, 'gate.completed', { id: gate.id, status: result.code === 0 ? 'passed' : 'failed', output });
    }

    const status = await git(['status', '--porcelain'], workspace);
    if (!status) throw new Error('Agent produced no file changes');
    await git(['add', '-A'], workspace);
    const diff = await git(['diff', '--cached', run.defaultBranch, '--no-color'], workspace);
    const diffStat = await git(['diff', '--cached', run.defaultBranch, '--stat', '--no-color'], workspace);
    const review = reviewEvidence({ diff, gates });
    await store.appendEvent(run.id, 'review.completed', redact(review, secrets));
    await git(['commit', '-m', `Deliver story ${run.storyId}`], workspace);
    const commitSha = await git(['rev-parse', 'HEAD'], workspace);
    if (review.status === 'approved') {
      await git(['push', 'origin', `HEAD:refs/heads/${run.branchName}`], workspace);
    }
    await store.completeRun({
      runId: run.id,
      workerId,
      commitSha,
      gates,
      reviewStatus: review.status,
      reviewSummary: review.summary,
      diff: redactText(diff, secrets),
      diffStat: redactText(diffStat, secrets),
    });
    await store.appendEvent(run.id, review.status === 'approved' ? 'evidence.ready' : 'run.failed', {
      commitSha,
      reviewStatus: review.status,
      gates: gates.map((gate) => ({ id: gate.id, status: gate.status })),
    });
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}

export async function runWorkerOnce(store: OrbitStore, adapter: AgentAdapter, workerId: string, timeoutMs = 120_000, leaseSeconds = 120): Promise<boolean> {
  const run = await store.claimRun(workerId, leaseSeconds);
  if (!run) return false;
  const secrets = secretValues();
  await store.appendEvent(run.id, 'run.started', { attempt: run.attempt, worker: 'isolated-worker' });
  // Heartbeat the lease while the agent and gates run, so a slow but live worker
  // is not mistaken for a lost one. A lost lease is detected by the next CAS write.
  let renewing = false;
  const heartbeat = setInterval(() => {
    if (renewing) return;
    renewing = true;
    store.renewLease(run.id, workerId, leaseSeconds)
      .catch(() => false)
      .finally(() => { renewing = false; });
  }, Math.max(1_000, Math.floor((leaseSeconds * 1_000) / 3)));
  heartbeat.unref();
  try {
    await executeClaim(store, adapter, run, workerId, timeoutMs, leaseSeconds);
  } catch (error) {
    const message = redactText(error instanceof Error ? error.message : 'Worker failed', secrets);
    try {
      const status = await store.retryRun(run.id, workerId, message);
      await store.appendEvent(run.id, status === 'QUEUED' ? 'run.retry' : 'run.failed', { message, attempt: run.attempt });
    } catch (retryError) {
      // The lease was already lost/reaped; the reaper owns the audit for that path.
      if (!(retryError instanceof Error && retryError.message === 'RUN_LEASE_LOST')) throw retryError;
    }
  } finally {
    clearInterval(heartbeat);
  }
  return true;
}
