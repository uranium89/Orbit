import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { arch, platform, release } from 'node:os';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

import { adminCredentials, orbitBaseUrl } from './env.mjs';

const execFileAsync = promisify(execFile);

/**
 * Milestone release evidence against the real Compose stack and the
 * deterministic fake agent. It records the health responses, the ordered event
 * stream, gate/review/diff evidence, the merge denial before human approval,
 * the approval, the merge, and the final Git state of the managed repository.
 *
 * The report contains ids, statuses, counts and SHA-256 hashes only: never a
 * credential, session cookie, raw agent output or gate output.
 */
const baseUrl = orbitBaseUrl();
const reportPath = resolve(process.cwd(), 'reports/release-evidence.json');
const checks = [];
const report = {
  passed: false,
  generatedAt: new Date().toISOString(),
  baseUrl,
  environment: { node: process.version, host: `${platform()} ${arch()} ${release()}` },
  health: {},
  run: {},
  events: [],
  gates: [],
  review: null,
  diff: null,
  denialBeforeApproval: null,
  approval: null,
  merge: null,
  transitions: [],
  git: null,
  checks,
};

function check(id, passed, detail) {
  checks.push({ id, passed, ...(detail === undefined ? {} : { detail }) });
  console.log(`${passed ? 'ok' : 'FAIL'} ${id}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`);
  if (!passed) throw new Error(`Release evidence check failed: ${id}`);
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

/** Unified diffs may differ only in the `index <blob>..<blob>` header lines between a staged and a committed diff. */
function normalizeDiff(diff) {
  return diff
    .split('\n')
    .filter((line) => !line.startsWith('index '))
    .join('\n')
    .trimEnd();
}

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

function sessionCookie(response) {
  const setCookie = response.headers.get('set-cookie');
  if (!setCookie) throw new Error('Login returned no session cookie.');
  const cookie = setCookie.split(';')[0];
  if (!cookie.startsWith('orbit_session=')) throw new Error('Login returned an unexpected cookie.');
  return cookie;
}

async function waitForRun(cookie, runId, accepted, statusSequence, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { json } = await expectOk(`/api/runs/${runId}`, { cookie });
    const run = json.run;
    if (statusSequence.at(-1) !== run.status) statusSequence.push(run.status);
    if (accepted.includes(run.status)) return run;
    if (run.status === 'FAILED') throw new Error(`Run ${runId} failed: ${run.error ?? 'unknown error'}`);
    await new Promise((done) => setTimeout(done, 1_000));
  }
  throw new Error(`Run ${runId} did not reach ${accepted.join(' or ')} within ${timeoutMs}ms.`);
}

/** Reads the managed bare repository inside the API container; argv only, no shell. */
async function repositoryGit(projectId, args) {
  if (!/^[0-9a-f-]{36}$/.test(projectId)) throw new Error('Unexpected project id shape.');
  const { stdout } = await execFileAsync('docker', ['compose', 'exec', '-T', 'api', 'git', `--git-dir=/data/repositories/${projectId}.git`, ...args], {
    maxBuffer: 10 * 1024 * 1024,
    timeout: 30_000,
  });
  return stdout.trim();
}

async function gitEvidence(projectId, approvedCommitSha, mergedCommitSha, recordedDiff) {
  const defaultBranchHead = await repositoryGit(projectId, ['rev-parse', 'refs/heads/main']);
  const mergedSecondParent = await repositoryGit(projectId, ['rev-parse', `${mergedCommitSha}^2`]);
  const mergeBase = await repositoryGit(projectId, ['merge-base', approvedCommitSha, mergedCommitSha]);
  let approvedIsAncestor = false;
  try {
    await repositoryGit(projectId, ['merge-base', '--is-ancestor', approvedCommitSha, mergedCommitSha]);
    approvedIsAncestor = true;
  } catch {
    approvedIsAncestor = false;
  }
  const mergedDiff = await repositoryGit(projectId, ['diff', `${mergedCommitSha}^1`, mergedCommitSha, '--no-color']);
  const mergedDiffSha256 = sha256(mergedDiff);
  const exactMatch = mergedDiffSha256 === sha256(recordedDiff);
  const normalizedMatch = sha256(normalizeDiff(mergedDiff)) === sha256(normalizeDiff(recordedDiff));
  return {
    defaultBranchHead,
    mergedSecondParent,
    mergeBase,
    approvedIsAncestor,
    mergedDiffSha256,
    exactMatch,
    normalizedMatch,
    headIsMergedCommit: defaultBranchHead === mergedCommitSha,
    secondParentIsApproved: mergedSecondParent === approvedCommitSha,
    mergeBaseIsApproved: mergeBase === approvedCommitSha,
  };
}

async function loginWithRetry(email, password) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const result = await request('/api/auth/login', { method: 'POST', body: { email, password } });
    if (result.response.ok) return result;
    if (result.response.status !== 429) throw new Error(`Login failed with HTTP ${result.response.status}.`);
    const retryAfter = Number(result.response.headers.get('retry-after'));
    const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 61_000;
    console.log(`Login throttled (5/minute per address); waiting ${Math.round(waitMs / 1000)}s before retrying.`);
    await new Promise((done) => setTimeout(done, waitMs));
  }
  throw new Error('Login stayed rate-limited after 3 attempts.');
}

async function main() {
  // 1. Health evidence from the published origin.
  const live = await expectOk('/health/live');
  const ready = await expectOk('/health/ready');
  report.health = {
    live: { httpStatus: live.response.status, body: live.json },
    ready: { httpStatus: ready.response.status, body: ready.json },
  };
  check('health.live', live.response.status === 200 && live.json?.status === 'ok' && live.json?.service === 'orbit-api');
  check('health.ready', ready.response.status === 200 && ready.json?.status === 'ready' && ready.json?.database === 'connected');

  // 2. Login and project/story setup.
  const { email, password } = adminCredentials();
  const login = await loginWithRetry(email, password);
  const cookie = sessionCookie(login.response);
  await expectOk('/api/auth/me', { cookie });
  check('session.authenticated', true);

  const projectName = `release-${Date.now()}`;
  const project = await expectOk('/api/projects', { method: 'POST', cookie, body: { name: projectName } });
  const projectId = project.json.project.id;
  const story = await expectOk(`/api/projects/${projectId}/stories`, {
    method: 'POST',
    cookie,
    body: {
      title: 'Release acceptance: deliver a testable change',
      description: 'Exercise the complete Compose vertical slice for release evidence.',
      acceptanceCriteria: 'Gates and review pass, a human approves, and the merged commit contains the approved diff.',
    },
  });
  const storyId = story.json.story.id;

  // 3. Dispatch is idempotent and executes in an isolated worker.
  const idempotencyKey = `release-${Date.now()}`;
  const dispatch = await expectOk(`/api/stories/${storyId}/runs`, { method: 'POST', cookie, headers: { 'idempotency-key': idempotencyKey } });
  const runId = dispatch.json.run.id;
  const replay = await expectOk(`/api/stories/${storyId}/runs`, { method: 'POST', cookie, headers: { 'idempotency-key': idempotencyKey } });
  check('dispatch.created', dispatch.response.status === 201);
  check('dispatch.idempotent', replay.json.run.id === runId && replay.json.idempotentReplay === true);

  const statusSequence = [dispatch.json.run.status];
  const awaiting = await waitForRun(cookie, runId, ['AWAITING_APPROVAL'], statusSequence);
  const approvedCommitSha = awaiting.commitSha;
  check('run.awaiting_approval', /^[0-9a-f]{40}$/.test(approvedCommitSha ?? ''), { status: awaiting.status });
  check('run.base_commit', /^[0-9a-f]{40}$/.test(awaiting.baseCommitSha ?? ''));

  // 4. Ordered event stream and quality evidence.
  const events = (await expectOk(`/api/runs/${runId}/events`, { cookie })).json.events;
  report.events = events.map((event) => ({ sequence: event.sequence, type: event.type }));
  const sequences = report.events.map((event) => event.sequence);
  check(
    'events.ordered',
    sequences.every((sequence, index) => index === 0 || sequence > sequences[index - 1]),
    { count: sequences.length },
  );
  for (const type of ['run.queued', 'gate.completed', 'evidence.ready']) {
    check(
      `events.has:${type}`,
      report.events.some((event) => event.type === type),
    );
  }

  const evidence = (await expectOk(`/api/runs/${runId}/evidence`, { cookie })).json.evidence;
  report.gates = evidence.gates.map((gate) => ({ id: gate.id, status: gate.status }));
  report.review = { status: evidence.review.status, reviewer: evidence.review.reviewer };
  const recordedDiff = evidence.diff ?? '';
  report.diff = {
    sha256: sha256(recordedDiff),
    bytes: Buffer.byteLength(recordedDiff),
    statLines: (evidence.diffStat ?? '').split('\n').filter(Boolean).length,
  };
  check('gates.all_passed', report.gates.length > 0 && report.gates.every((gate) => gate.status === 'passed'), { gates: report.gates.map((gate) => gate.id) });
  check('review.approved', report.review.status === 'approved');
  check('diff.recorded', recordedDiff.length > 0 && report.diff.sha256.length === 64);

  // 5. Merge must be denied before any human approval.
  const denied = await request(`/api/runs/${runId}/merge`, { method: 'POST', cookie, body: { commitSha: approvedCommitSha } });
  const afterDenial = (await expectOk(`/api/runs/${runId}`, { cookie })).json.run;
  report.denialBeforeApproval = { httpStatus: denied.response.status, code: denied.json?.error?.code ?? null, runStatusAfter: afterDenial.status };
  check('merge.denied_before_approval', !denied.response.ok && afterDenial.status === 'AWAITING_APPROVAL', report.denialBeforeApproval);

  // 6. Explicit human approval, then the separate merge action.
  const approval = await expectOk(`/api/runs/${runId}/approval`, { method: 'POST', cookie, body: { commitSha: approvedCommitSha } });
  report.approval = { commitSha: approvedCommitSha, approvedAt: approval.json.run.humanApproval?.approvedAt ?? null };
  check('approval.recorded', approval.json.run.humanApproval !== null && approval.json.run.status === 'AWAITING_APPROVAL');

  const merge = await expectOk(`/api/runs/${runId}/merge`, { method: 'POST', cookie, body: { commitSha: approvedCommitSha } });
  const mergedCommitSha = merge.json.run.mergedCommitSha;
  report.merge = { mergedCommitSha, status: merge.json.run.status };
  check('merge.completed', merge.json.run.status === 'MERGED' && /^[0-9a-f]{40}$/.test(mergedCommitSha ?? ''));

  const transitions = (await expectOk(`/api/runs/${runId}/transitions`, { cookie })).json.transitions;
  report.transitions = transitions.map((transition) => `${transition.fromStatus}->${transition.toStatus}:${transition.actorType}`);
  for (const expected of ['AWAITING_APPROVAL->MERGING:user', 'MERGING->MERGED:user']) {
    check(`transitions.has:${expected}`, report.transitions.includes(expected));
  }

  const postEvents = (await expectOk(`/api/runs/${runId}/events`, { cookie })).json.events.map((event) => event.type);
  for (const type of ['merge.denied', 'human.approved', 'merge.started', 'merge.completed']) {
    check(`events.has:${type}`, postEvents.includes(type));
  }

  // 7. Final Git evidence: the merged commit is a merge of the approved commit on top of the reviewed base.
  const git = await gitEvidence(projectId, approvedCommitSha, mergedCommitSha, recordedDiff);
  report.git = git;
  check('git.branch_head_is_merged', git.headIsMergedCommit);
  check('git.second_parent_is_approved', git.secondParentIsApproved);
  check('git.approved_is_ancestor', git.approvedIsAncestor && git.mergeBaseIsApproved);
  check('git.merged_diff_matches_approved_diff', git.normalizedMatch, { exact: git.exactMatch });

  report.run = {
    projectId,
    storyId,
    runId,
    statusSequence,
    baseCommitSha: awaiting.baseCommitSha,
    approvedCommitSha,
    mergedCommitSha,
  };
  report.passed = true;
  return report;
}

try {
  await main();
  console.log('\nRelease evidence passed.');
} catch (error) {
  report.passed = false;
  report.error = error instanceof Error ? error.message : String(error);
  console.error(`\nRelease evidence failed: ${report.error}`);
  process.exitCode = 1;
} finally {
  await mkdir(resolve(process.cwd(), 'reports'), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Report: reports/release-evidence.json (${report.passed ? 'passed' : 'failed'})`);
}
