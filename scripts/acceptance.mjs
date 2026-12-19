import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { adminCredentials, orbitBaseUrl } from './env.mjs';

/**
 * API-level acceptance test for the deployed vertical slice:
 * login -> project/story -> dispatch (idempotent) -> gates/review ->
 * human approval -> merge. It talks to the real stack over HTTP and never
 * prints credentials or session cookies.
 */
const baseUrl = orbitBaseUrl();
const reportPath = resolve(process.cwd(), 'reports/acceptance.json');
const steps = [];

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
    signal: AbortSignal.timeout(15_000),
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
  steps.push({ step, ...detail });
  console.log(`ok ${step}${Object.keys(detail).length ? ` ${JSON.stringify(detail)}` : ''}`);
}

function sessionCookie(response) {
  const setCookie = response.headers.get('set-cookie');
  if (!setCookie) throw new Error('Login returned no session cookie.');
  const cookie = setCookie.split(';')[0];
  if (!cookie.startsWith('orbit_session=')) throw new Error('Login returned an unexpected cookie.');
  return cookie;
}

async function waitForRun(cookie, runId, accepted, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { json } = await expectOk(`/api/runs/${runId}`, { cookie });
    const run = json.run;
    if (accepted.includes(run.status)) return run;
    if (run.status === 'FAILED') throw new Error(`Run ${runId} failed: ${run.error ?? 'unknown error'}`);
    await new Promise((done) => setTimeout(done, 1_000));
  }
  throw new Error(`Run ${runId} did not reach ${accepted.join(' or ')} within ${timeoutMs}ms.`);
}

async function main() {
  const { email, password } = adminCredentials();
  const login = await expectOk('/api/auth/login', { method: 'POST', body: { email, password } });
  const cookie = sessionCookie(login.response);
  record('login', { user: login.json.user.email });

  const me = await expectOk('/api/auth/me', { cookie });
  if (me.json.user.email !== email) throw new Error('Session did not resolve to the configured admin.');
  record('session');

  const projectName = `acceptance-${Date.now()}`;
  const project = await expectOk('/api/projects', { method: 'POST', cookie, body: { name: projectName } });
  const projectId = project.json.project.id;
  record('project.created', { projectId });

  const story = await expectOk(`/api/projects/${projectId}/stories`, {
    method: 'POST',
    cookie,
    body: {
      title: 'Acceptance: deliver a testable change',
      description: 'Exercise the deployed vertical slice through the public API.',
      acceptanceCriteria: 'Gates and review pass, a human approves, and the merge is recorded.',
    },
  });
  const storyId = story.json.story.id;
  record('story.created', { storyId });

  const idempotencyKey = `acceptance-${Date.now()}`;
  const dispatch = await expectOk(`/api/stories/${storyId}/runs`, {
    method: 'POST',
    cookie,
    headers: { 'idempotency-key': idempotencyKey },
  });
  const runId = dispatch.json.run.id;
  if (dispatch.response.status !== 201) throw new Error(`Expected a new run, got HTTP ${dispatch.response.status}.`);
  record('run.dispatched', { runId });

  const replay = await expectOk(`/api/stories/${storyId}/runs`, {
    method: 'POST',
    cookie,
    headers: { 'idempotency-key': idempotencyKey },
  });
  if (replay.json.run.id !== runId || replay.json.idempotentReplay !== true) {
    throw new Error('Dispatching with the same Idempotency-Key did not replay the original run.');
  }
  record('run.dispatch.idempotent');

  const awaiting = await waitForRun(cookie, runId, ['AWAITING_APPROVAL']);
  if (!/^[0-9a-f]{40}$/.test(awaiting.commitSha ?? '')) throw new Error('Run has no proposed commit.');
  record('run.awaiting_approval', { commitSha: awaiting.commitSha });

  const evidence = await expectOk(`/api/runs/${runId}/evidence`, { cookie });
  const gates = evidence.json.evidence.gates;
  if (!gates.length || gates.some((gate) => gate.status !== 'passed')) throw new Error('Not every quality gate passed.');
  if (evidence.json.evidence.review.status !== 'approved') throw new Error('Independent review did not approve the change.');
  if (!evidence.json.evidence.diff) throw new Error('No exact diff was recorded.');
  record('evidence.ready', { gates: gates.map((gate) => gate.id) });

  const approval = await expectOk(`/api/runs/${runId}/approval`, { method: 'POST', cookie, body: { commitSha: awaiting.commitSha } });
  if (approval.json.run.humanApproval === null) throw new Error('Human approval was not recorded.');
  record('human.approved');

  const merge = await expectOk(`/api/runs/${runId}/merge`, { method: 'POST', cookie, body: { commitSha: awaiting.commitSha } });
  if (merge.json.run.status !== 'MERGED' || !/^[0-9a-f]{40}$/.test(merge.json.run.mergedCommitSha ?? '')) {
    throw new Error('Merge did not complete with a recorded merged commit.');
  }
  record('merge.completed', { mergedCommitSha: merge.json.run.mergedCommitSha });

  const transitions = await expectOk(`/api/runs/${runId}/transitions`, { cookie });
  const history = transitions.json.transitions.map((transition) => `${transition.fromStatus}->${transition.toStatus}`);
  for (const expected of ['AWAITING_APPROVAL->MERGING', 'MERGING->MERGED']) {
    if (!history.includes(expected)) throw new Error(`Transition history is missing ${expected}.`);
  }
  record('transitions.audited', { transitions: history.length });

  await mkdir(resolve(process.cwd(), 'reports'), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify({ passed: true, baseUrl, runId, projectId, storyId, steps }, null, 2)}\n`);
  console.log(`\nAcceptance passed against ${baseUrl}. Report: reports/acceptance.json`);
}

main().catch(async (error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`\nAcceptance failed against ${baseUrl}: ${message}`);
  await mkdir(resolve(process.cwd(), 'reports'), { recursive: true }).catch(() => undefined);
  await writeFile(reportPath, `${JSON.stringify({ passed: false, baseUrl, steps, error: message }, null, 2)}\n`).catch(() => undefined);
  process.exitCode = 1;
});
