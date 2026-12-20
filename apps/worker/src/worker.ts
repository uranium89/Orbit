import { appendFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { parseOrbitConfig, type AgentRecord } from '@orbit/contracts';
import {
  buildAgentPrompt,
  classifyAgentFailure,
  explainGateFailure,
  providerFailureFromRecords,
  redact,
  redactPaths,
  redactText,
  reviewEvidence,
  STORY_NO_CHANGES_MESSAGE,
  type QualityGate,
} from '@orbit/core';
import { assertDiskCapacity, git, OrbitStore, type ClaimedRun } from '@orbit/database';

import type { AgentAdapter } from './agent.ts';
import { executeAgent } from './agent.ts';
import { runGate } from './process.ts';

const MAX_EVENT_PAYLOAD_BYTES = 32_768;

export function agentEventType(record: AgentRecord): string {
  return `agent.${record.type.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 64)}`;
}

/** Bounds and redacts an untrusted agent record before it is persisted or streamed. */
export function boundedAgentPayload(record: AgentRecord, secrets: readonly string[], paths: readonly string[] = []): Record<string, unknown> {
  const redacted = redactPaths(redact(record, secrets), paths) as Record<string, unknown>;
  const serialized = JSON.stringify(redacted);
  const bytes = Buffer.byteLength(serialized, 'utf8');
  if (bytes <= MAX_EVENT_PAYLOAD_BYTES) return redacted;
  const message = typeof redacted.message === 'string' ? redacted.message.slice(0, 2_000) : '';
  return { truncated: true, type: redacted.type, message: redactPaths(redactText(message, secrets), paths), originalBytes: bytes };
}

function boundedText(text: string, max = 20_000): string {
  return text.length > max ? `${text.slice(0, max)}\n[truncated]` : text;
}

function secretValues(): string[] {
  const secrets: string[] = [];
  for (const [key, value] of Object.entries(process.env)) {
    if (value && /(?:PASSWORD|SECRET|TOKEN|API_KEY)/.test(key)) secrets.push(value);
  }
  // Credential names are explicit even when a provider uses a name the heuristic misses.
  for (const name of (process.env.ORBIT_FA_CREDENTIAL_ENV ?? '').split(',').map((entry) => entry.trim())) {
    const value = name ? process.env[name] : undefined;
    if (value) secrets.push(value);
  }
  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl) {
    try {
      const password = new URL(databaseUrl).password;
      if (password) secrets.push(decodeURIComponent(password));
    } catch {
      /* Configuration validation reports malformed URLs. */
    }
  }
  return secrets;
}

export interface AgentLimits {
  maxRecords?: number;
  maxRecordBytes?: number;
  maxLineBytes?: number;
  maxFileBytes?: number;
  maxOpenFiles?: number;
  minFreeBytes?: number;
}

async function executeClaim(
  store: OrbitStore,
  adapter: AgentAdapter,
  run: ClaimedRun,
  workerId: string,
  timeoutMs: number,
  leaseSeconds: number,
  limits: AgentLimits = {},
): Promise<void> {
  // Fail before cloning or invoking the agent when the host is nearly full.
  if (limits.minFreeBytes !== undefined) await assertDiskCapacity(tmpdir(), limits.minFreeBytes);
  const workspace = await mkdtemp(resolve(tmpdir(), 'orbit-run-'));
  const secrets = secretValues();
  try {
    await git(['clone', '--no-local', run.repositoryPath, workspace]);
    await git(['checkout', '-b', run.branchName], workspace);
    // The exact base the diff and gates are computed against; merge re-checks it.
    const baseCommitSha = await git(['rev-parse', 'HEAD'], workspace);
    await git(['config', 'user.email', 'orbit-agent@localhost'], workspace);
    await git(['config', 'user.name', 'Orbit agent'], workspace);
    // The gates that judge the run come from the reviewed base commit. Read
    // them before the agent starts so the scaffold contract is part of its
    // prompt, and keep using the same parsed set afterwards.
    const config = parseOrbitConfig(await git(['show', `${baseCommitSha}:.orbit.yml`], workspace));
    // Agent HOME/TMPDIR live inside the checkout; keep them out of the delivered diff.
    await appendFile(resolve(workspace, '.git/info/exclude'), '\n.orbit-agent/\n');
    await store.renewLease(run.id, workerId, leaseSeconds);
    const result = await executeAgent(adapter, {
      cwd: workspace,
      prompt: buildAgentPrompt({ title: run.storyTitle, refinedStory: run.refinedStory, gates: config.gates }),
      timeoutMs,
      runId: run.id,
      ...(limits.maxRecords !== undefined ? { maxRecords: limits.maxRecords } : {}),
      ...(limits.maxRecordBytes !== undefined ? { maxRecordBytes: limits.maxRecordBytes } : {}),
      ...(limits.maxLineBytes !== undefined ? { maxLineBytes: limits.maxLineBytes } : {}),
      ...(limits.maxFileBytes !== undefined ? { maxFileBytes: limits.maxFileBytes } : {}),
      ...(limits.maxOpenFiles !== undefined ? { maxOpenFiles: limits.maxOpenFiles } : {}),
    });
    for (const record of result.records) {
      await store.appendEvent(run.id, agentEventType(record), boundedAgentPayload(record, secrets, [workspace]));
    }
    if (result.stderr) {
      await store.appendEvent(run.id, 'agent.stderr', { message: boundedText(redactPaths(redactText(result.stderr, secrets), [workspace]), 8_000) });
    }
    if (result.errors.length > 0) {
      await store.appendEvent(run.id, 'agent.records.invalid', {
        count: result.errors.length,
        errors: result.errors.slice(0, 10).map((error) => redactText(error, secrets)),
      });
      throw new Error(`Agent emitted ${result.errors.length} invalid JSONL record(s)`);
    }
    const providerFailure = providerFailureFromRecords(result.records);
    if (providerFailure) throw new Error(`Agent failed: ${providerFailure}`);
    if (result.exitCode !== 0) throw new Error(`Agent exited with code ${result.exitCode ?? 'timeout'}`);

    // A run that changed nothing has no diff to review and no gate result that
    // could be trusted, so it ends before gates/review with an actionable story
    // error instead of a generic failure or a retry of the same vague story.
    const status = await git(['status', '--porcelain'], workspace);
    if (!status) throw new Error(STORY_NO_CHANGES_MESSAGE);

    await store.setTesting(run.id, workerId);
    await store.appendEvent(run.id, 'gates.started', {});
    // Gates come from the reviewed base commit, never from the agent's working
    // tree: otherwise the agent could weaken or replace the gates that judge it.
    const gates: (QualityGate & { output: string; message?: string })[] = [];
    for (const gate of config.gates) {
      await store.renewLease(run.id, workerId, leaseSeconds);
      const result = await runGate(gate.command, workspace, gate.timeoutMs);
      const failure =
        result.code === 0 ? null : explainGateFailure({ gateId: gate.id, command: gate.command, exitCode: result.code, output: result.output, workspace });
      const output = boundedText(
        redactText(redactPaths(failure ? `${failure.message}\n\nGate output:\n${failure.output}` : result.output, [workspace]), secrets),
      );
      gates.push({ id: gate.id, status: result.code === 0 ? 'passed' : 'failed', output, ...(failure ? { message: failure.message } : {}) });
      await store.appendEvent(run.id, 'gate.completed', { id: gate.id, status: result.code === 0 ? 'passed' : 'failed', output });
    }

    await git(['add', '-A'], workspace);
    const diff = await git(['diff', '--cached', run.defaultBranch, '--no-color'], workspace);
    const diffStat = await git(['diff', '--cached', run.defaultBranch, '--stat', '--no-color'], workspace);
    const review = reviewEvidence({ diff, gates });
    const failedGateMessages = gates.filter((gate) => gate.status === 'failed' && gate.message).map((gate) => gate.message!);
    const finalReview = {
      status: review.status,
      summary: boundedText(review.status === 'approved' ? review.summary : failedGateMessages.join(' ') || review.summary, 2_000),
    };
    await store.appendEvent(run.id, 'review.completed', redact(finalReview, secrets));
    await git(['commit', '-m', `Deliver story ${run.storyId}`], workspace);
    const commitSha = await git(['rev-parse', 'HEAD'], workspace);
    if (finalReview.status === 'approved') {
      await git(['push', 'origin', `HEAD:refs/heads/${run.branchName}`], workspace);
    }
    await store.completeRun({
      runId: run.id,
      workerId,
      commitSha,
      gates,
      reviewStatus: finalReview.status,
      reviewSummary: finalReview.summary,
      diff: redactText(diff, secrets),
      diffStat: redactText(diffStat, secrets),
      baseCommitSha,
    });
    await store.appendEvent(run.id, finalReview.status === 'approved' ? 'evidence.ready' : 'run.failed', {
      commitSha,
      baseCommitSha,
      reviewStatus: finalReview.status,
      gates: gates.map((gate) => ({ id: gate.id, status: gate.status })),
    });
  } catch (error) {
    // Git, gate and agent errors can embed the checkout path; the run error is
    // persisted and shown to the user, so scrub it at the boundary.
    throw new Error(redactPaths(error instanceof Error ? error.message : 'Worker failed', [workspace]));
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}

export async function runWorkerOnce(
  store: OrbitStore,
  adapter: AgentAdapter,
  workerId: string,
  timeoutMs = 120_000,
  leaseSeconds = 120,
  limits: AgentLimits = {},
): Promise<boolean> {
  const run = await store.claimRun(workerId, leaseSeconds);
  if (!run) return false;
  const secrets = secretValues();
  await store.appendEvent(run.id, 'run.started', { attempt: run.attempt, worker: 'isolated-worker' });
  // Heartbeat the lease while the agent and gates run, so a slow but live worker
  // is not mistaken for a lost one. A lost lease is detected by the next CAS write.
  let renewing = false;
  const heartbeat = setInterval(
    () => {
      if (renewing) return;
      renewing = true;
      store
        .renewLease(run.id, workerId, leaseSeconds)
        .catch(() => false)
        .finally(() => {
          renewing = false;
        });
    },
    Math.max(1_000, Math.floor((leaseSeconds * 1_000) / 3)),
  );
  heartbeat.unref();
  try {
    await executeClaim(store, adapter, run, workerId, timeoutMs, leaseSeconds, limits);
  } catch (error) {
    const message = redactText(error instanceof Error ? error.message : 'Worker failed', secrets);
    const failure = classifyAgentFailure(message);
    try {
      const status = await store.retryRun(run.id, workerId, message, { retryable: failure.retryable });
      await store.appendEvent(run.id, status === 'QUEUED' ? 'run.retry' : 'run.failed', {
        message,
        attempt: run.attempt,
        category: failure.category,
        retryable: failure.retryable,
      });
    } catch (retryError) {
      // The lease was already lost/reaped; the reaper owns the audit for that path.
      if (!(retryError instanceof Error && retryError.message === 'RUN_LEASE_LOST')) throw retryError;
    }
  } finally {
    clearInterval(heartbeat);
  }
  return true;
}
