#!/usr/bin/env node
/**
 * Live `fa` acceptance rehearsal (issue #29).
 *
 * Drives the same human-approved vertical slice as scripts/acceptance.mjs
 * (login -> project/story -> idempotent dispatch -> gates/review ->
 * pre-approval merge denial -> human approval -> merge) against a running
 * Orbit stack whose worker uses ORBIT_AGENT_MODE=fa. A real model can take
 * minutes, so the wait is configurable and the story is concrete enough to
 * produce a reviewable change.
 *
 * Required: ORBIT_ADMIN_EMAIL, ORBIT_ADMIN_PASSWORD, ORBIT_BASE_URL.
 * The worker configuration (ORBIT_FA_PROVIDER/MODEL/CREDENTIAL_ENV and the
 * provider credential itself) is consumed by the worker, never by this script.
 *
 * The report contains no credential, cookie, prompt or agent output: only run
 * ids, statuses, commit ids, gate ids/statuses, reviewer, diff size/hash and
 * timings. It is written to reports/ (gitignored) by default.
 */
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const baseUrl = (process.env.ORBIT_BASE_URL ?? 'http://127.0.0.1:8080').replace(/\/$/, '');
const email = process.env.ORBIT_ADMIN_EMAIL;
const password = process.env.ORBIT_ADMIN_PASSWORD;
if (!email || !password) throw new Error('ORBIT_ADMIN_EMAIL and ORBIT_ADMIN_PASSWORD are required.');
const waitMs = Number(process.env.ORBIT_ACCEPTANCE_TIMEOUT_MS ?? 900_000);
const reportPath = resolve(process.env.ORBIT_ACCEPTANCE_REPORT ?? 'reports/live-fa-acceptance.json');
const storySpec = {
  title: process.env.ORBIT_ACCEPTANCE_STORY_TITLE ?? 'Live acceptance: deliver a testable module',
  description:
    process.env.ORBIT_ACCEPTANCE_STORY_DESCRIPTION ??
    'Create agent.js exporting a function deliver(value) that returns String(value).trim(), and agent.test.js using node:test and node:assert/strict that covers it (including leading/trailing whitespace). Do not import child_process. The repository security gate reads agent.js, and the tests gate runs `node --test`, so both must pass. Do not modify README.md, .orbit.yml or scripts/.',
  acceptanceCriteria:
    process.env.ORBIT_ACCEPTANCE_STORY_CRITERIA ??
    'agent.js and agent.test.js exist, `node --test` passes, the security gate passes, and no other file changes.',
};
const steps = [];
const startedAt = Date.now();

async function request(path, options = {}) {
  const { method = 'GET', cookie, body, headers = {} } = options;
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(cookie ? { cookie } : {}),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { response, json, text };
}

async function expectOk(path, options) {
  const result = await request(path, options);
  if (!result.response.ok) {
    const code = result.json?.error?.code ?? result.text.slice(0, 200);
    throw new Error(`${options?.method ?? 'GET'} ${path} -> HTTP ${result.response.status} (${code})`);
  }
  return result;
}

function record(step, detail = {}) {
  steps.push({ step, atMs: Date.now() - startedAt, ...detail });
  console.log(`ok ${step}${Object.keys(detail).length ? ` ${JSON.stringify(detail)}` : ''}`);
}

const report = {
  passed: false,
  baseUrl,
  model: process.env.ORBIT_FA_MODEL ?? null,
  provider: process.env.ORBIT_FA_PROVIDER ?? null,
  outputMode: process.env.ORBIT_FA_OUTPUT_MODE ?? 'json',
  steps,
};

try {
  const login = await expectOk('/api/auth/login', { method: 'POST', body: { email, password } });
  const cookie = login.response.headers.get('set-cookie').split(';')[0];
  record('login');

  const suffix = Date.now();
  const project = await expectOk('/api/projects', { method: 'POST', cookie, body: { name: `live-fa-${suffix}` } });
  const projectId = project.json.project.id;
  record('project.created', { projectId });

  const story = await expectOk(`/api/projects/${projectId}/stories`, { method: 'POST', cookie, body: storySpec });
  const storyId = story.json.story.id;
  record('story.created', { storyId });

  const idempotencyKey = `live-${suffix}`;
  const dispatch = await expectOk(`/api/stories/${storyId}/runs`, {
    method: 'POST',
    cookie,
    headers: { 'idempotency-key': idempotencyKey },
  });
  const runId = dispatch.json.run.id;
  record('run.dispatched', { runId });

  const replay = await expectOk(`/api/stories/${storyId}/runs`, {
    method: 'POST',
    cookie,
    headers: { 'idempotency-key': idempotencyKey },
  });
  if (replay.json.run.id !== runId || replay.json.idempotentReplay !== true) throw new Error('Idempotent replay failed.');
  record('run.dispatch.idempotent');

  const statusSequence = [dispatch.json.run.status];
  const deadline = Date.now() + waitMs;
  let run = dispatch.json.run;
  while (run.status !== 'AWAITING_APPROVAL') {
    if (Date.now() > deadline) throw new Error(`Run did not reach AWAITING_APPROVAL within ${waitMs}ms (last ${run.status}).`);
    if (run.status === 'FAILED') throw new Error(`Run failed: ${run.error ?? 'unknown error'}`);
    await new Promise((done) => setTimeout(done, 2_000));
    run = (await expectOk(`/api/runs/${runId}`, { cookie })).json.run;
    if (statusSequence.at(-1) !== run.status) statusSequence.push(run.status);
  }
  report.runId = runId;
  report.statusSequence = statusSequence;
  report.proposedCommitSha = run.commitSha;
  record('run.awaiting_approval', { statuses: statusSequence.join(' -> '), commitSha: run.commitSha });

  const evidence = (await expectOk(`/api/runs/${runId}/evidence`, { cookie })).json.evidence;
  if (!evidence.gates.length || evidence.gates.some((gate) => gate.status !== 'passed')) throw new Error('Not every quality gate passed.');
  if (evidence.review.status !== 'approved') throw new Error('Independent review did not approve the change.');
  if (!evidence.diff) throw new Error('No exact diff was recorded.');
  report.gates = evidence.gates.map((gate) => ({ id: gate.id, status: gate.status }));
  report.review = { status: evidence.review.status, reviewer: evidence.review.reviewer ?? null };
  report.diff = {
    bytes: evidence.diff.length,
    sha256: createHash('sha256').update(evidence.diff).digest('hex'),
  };
  record('evidence.ready', { gates: report.gates.map((gate) => gate.id), reviewer: report.review.reviewer });

  const denied = await request(`/api/runs/${runId}/merge`, { method: 'POST', cookie, body: { commitSha: run.commitSha } });
  if (denied.response.ok) throw new Error('Merge was allowed before human approval.');
  report.mergeDeniedBeforeApproval = denied.response.status;
  record('merge.denied_before_approval', { status: denied.response.status });

  const approval = await expectOk(`/api/runs/${runId}/approval`, { method: 'POST', cookie, body: { commitSha: run.commitSha } });
  if (approval.json.run.humanApproval === null) throw new Error('Human approval was not recorded.');
  record('human.approved');

  const merge = await expectOk(`/api/runs/${runId}/merge`, { method: 'POST', cookie, body: { commitSha: run.commitSha } });
  if (merge.json.run.status !== 'MERGED') throw new Error(`Merge ended in ${merge.json.run.status}.`);
  report.mergedCommitSha = merge.json.run.mergedCommitSha;
  record('merge.completed', { mergedCommitSha: report.mergedCommitSha });

  const transitions = (await expectOk(`/api/runs/${runId}/transitions`, { cookie })).json.transitions;
  report.transitions = transitions.map((transition) => `${transition.fromStatus}->${transition.toStatus}`);
  record('transitions.audited', { count: report.transitions.length });
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  console.error(`FAIL ${report.error}`);
} finally {
  report.durationMs = Date.now() - startedAt;
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Report: ${reportPath} (${report.passed ? 'passed' : 'failed'})`);
  if (!report.passed) process.exitCode = 1;
}
