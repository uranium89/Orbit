/**
 * Shared helpers for the desktop smoke scripts.
 *
 * They start the same DesktopBackend the Electron main process uses and talk
 * to it over the local UI origin, so the checks exercise the production proxy,
 * session cookie and worker path without Docker or a display.
 */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DesktopBackend } from '../apps/desktop/src/backend.ts';

const appPath = fileURLToPath(new URL('../apps/desktop', import.meta.url));
const repositoryRoot = fileURLToPath(new URL('..', import.meta.url));

export function assert(condition, message) {
  if (!condition) throw new Error(message);
}

export function desktopLayout(bundled) {
  if (!bundled) return undefined;
  return {
    backendRoot: join(appPath, 'dist/backend'),
    apiEntry: join(appPath, 'dist/backend/api.mjs'),
    workerEntry: join(appPath, 'dist/backend/worker.mjs'),
    migrateEntry: join(appPath, 'dist/backend/migrate.mjs'),
    webRoot: join(repositoryRoot, 'apps/web/dist'),
  };
}

export function createDesktopBackend({ userData, bundled = false, onLog }) {
  const layout = desktopLayout(bundled);
  return new DesktopBackend({
    userData,
    appPath,
    resourcesPath: '',
    isPackaged: false,
    ...(layout ? { layout } : {}),
    onLog:
      onLog ??
      ((entry) => {
        if (entry.stream === 'stderr') console.error(entry.message);
      }),
  });
}

export async function request(base, path, options = {}) {
  const { method = 'GET', cookie, body, headers = {} } = options;
  const response = await fetch(`${base}${path}`, {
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
  let json;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  return { response, json, text };
}

export async function expectOk(base, path, options) {
  const result = await request(base, path, options);
  if (!result.response.ok) {
    const code = result.json?.error?.code ?? result.text.slice(0, 200);
    throw new Error(`${options?.method ?? 'GET'} ${path} -> HTTP ${result.response.status} (${code})`);
  }
  return result.json;
}

/** Logs in with the persisted local admin credentials; never prints them. */
export async function login(base, userData) {
  const settings = JSON.parse(await readFile(join(userData, 'settings.json'), 'utf8'));
  const result = await request(base, '/api/auth/login', {
    method: 'POST',
    body: { email: settings.adminEmail, password: settings.adminPassword },
  });
  assert(result.response.status === 200, `login failed: HTTP ${result.response.status}`);
  const cookie = (result.response.headers.get('set-cookie') ?? '').split(';')[0];
  assert(cookie.startsWith('orbit_session='), 'login did not set the session cookie');
  return { cookie, settings };
}

export async function waitForRun(base, cookie, runId, accepted, timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { run } = await expectOk(base, `/api/runs/${runId}`, { cookie });
    if (accepted.includes(run.status)) return run;
    if (run.status === 'FAILED') throw new Error(`Run ${runId} failed: ${run.error ?? 'unknown error'}`);
    await new Promise((done) => setTimeout(done, 1_000));
  }
  throw new Error(`Run ${runId} did not reach ${accepted.join(' or ')} within ${timeoutMs}ms.`);
}

/**
 * The acceptance path against a running desktop backend: project/story,
 * dispatch (and its idempotent replay), gates/review/diff, human approval and
 * merge. Returns the ids so a later launch can prove they were persisted.
 */
export async function exerciseWorkflow(base, cookie) {
  const project = await expectOk(base, '/api/projects', { method: 'POST', cookie, body: { name: `desktop-acceptance-${Date.now()}` } });
  const projectId = project.project.id;
  console.log(`PASS project created (${projectId})`);

  const story = await expectOk(base, `/api/projects/${projectId}/stories`, {
    method: 'POST',
    cookie,
    body: {
      title: 'Desktop acceptance: deliver a testable change',
      description: 'Created without Docker or Compose.',
      acceptanceCriteria: 'Gates and review pass, a human approves, and the merge is recorded.',
    },
  });
  const storyId = story.story.id;
  console.log(`PASS story created (${storyId})`);

  const idempotencyKey = `desktop-acceptance-${Date.now()}`;
  const dispatched = await expectOk(base, `/api/stories/${storyId}/runs`, { method: 'POST', cookie, headers: { 'idempotency-key': idempotencyKey } });
  const runId = dispatched.run.id;
  console.log(`PASS run dispatched (${runId})`);

  const replay = await expectOk(base, `/api/stories/${storyId}/runs`, { method: 'POST', cookie, headers: { 'idempotency-key': idempotencyKey } });
  assert(replay.run.id === runId && replay.idempotentReplay === true, 'dispatching with the same Idempotency-Key did not replay the original run');
  console.log('PASS dispatch is idempotent');

  const awaiting = await waitForRun(base, cookie, runId, ['AWAITING_APPROVAL']);
  assert(/^[0-9a-f]{40}$/.test(awaiting.commitSha ?? ''), 'run has no proposed commit');
  console.log(`PASS run awaiting approval (${awaiting.commitSha})`);

  const evidence = await expectOk(base, `/api/runs/${runId}/evidence`, { cookie });
  const gates = evidence.evidence.gates;
  assert(gates.length > 0 && gates.every((gate) => gate.status === 'passed'), 'not every quality gate passed');
  assert(evidence.evidence.review.status === 'approved', 'independent review did not approve the change');
  assert(evidence.evidence.diff, 'no exact diff was recorded');
  console.log(`PASS evidence ready (gates: ${gates.map((gate) => gate.id).join(', ')})`);

  await expectOk(base, `/api/runs/${runId}/approval`, { method: 'POST', cookie, body: { commitSha: awaiting.commitSha } });
  console.log('PASS human approval recorded');

  const merge = await expectOk(base, `/api/runs/${runId}/merge`, { method: 'POST', cookie, body: { commitSha: awaiting.commitSha } });
  assert(merge.run.status === 'MERGED' && /^[0-9a-f]{40}$/.test(merge.run.mergedCommitSha ?? ''), 'merge did not complete with a recorded merged commit');
  console.log(`PASS merge completed (${merge.run.mergedCommitSha})`);

  const transitions = await expectOk(base, `/api/runs/${runId}/transitions`, { cookie });
  const history = transitions.transitions.map((transition) => `${transition.fromStatus}->${transition.toStatus}`);
  for (const expected of ['AWAITING_APPROVAL->MERGING', 'MERGING->MERGED']) {
    assert(history.includes(expected), `transition history is missing ${expected}`);
  }
  console.log(`PASS transitions audited (${history.length})`);

  return { projectId, storyId, runId, mergedCommitSha: merge.run.mergedCommitSha };
}

/** Proves a previous launch's data survived an upgrade/restart. */
export async function assertPersisted(base, cookie, workflow) {
  const project = await expectOk(base, `/api/projects/${workflow.projectId}`, { cookie });
  assert(project.project.id === workflow.projectId, 'project did not survive the restart');
  const story = await expectOk(base, `/api/projects/${workflow.projectId}/stories/${workflow.storyId}`, { cookie });
  assert(story.story.id === workflow.storyId, 'story did not survive the restart');
  const { run } = await expectOk(base, `/api/runs/${workflow.runId}`, { cookie });
  assert(run.status === 'MERGED' && run.mergedCommitSha === workflow.mergedCommitSha, 'merged run did not survive the restart');
  console.log('PASS upgrade/restart preserved the project, story and merged run');
}

/** Reads /proc so a test can prove a process is really gone (Linux only). */
export async function findProcesses(marker) {
  const pids = [];
  for (const entry of await readdir('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const commandLine = (await readFile(`/proc/${entry}/cmdline`)).toString('utf8').split('\0').filter(Boolean).join(' ');
      if (commandLine.includes(marker)) pids.push(Number(entry));
    } catch {
      continue;
    }
  }
  return pids;
}

export function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function waitFor(predicate, { label, timeoutMs = 30_000, intervalMs = 250 }) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((done) => setTimeout(done, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}.`);
}

/** Resolves with the first stdout line matching the pattern. */
export function waitForLine(stream, pattern, { label, timeoutMs = 180_000 }) {
  return new Promise((resolve, reject) => {
    let buffered = '';
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out after ${timeoutMs}ms waiting for ${label}.`));
    }, timeoutMs);
    const onData = (chunk) => {
      buffered += chunk.toString('utf8');
      let index;
      while ((index = buffered.indexOf('\n')) >= 0) {
        const line = buffered.slice(0, index);
        buffered = buffered.slice(index + 1);
        const match = line.match(pattern);
        if (match) {
          cleanup();
          resolve(match);
          return;
        }
      }
    };
    const onExit = (code, signal) => {
      cleanup();
      reject(new Error(`Process exited (code ${code}, signal ${signal}) before ${label}.`));
    };
    const cleanup = () => {
      clearTimeout(timer);
      stream.off('data', onData);
      stream.off('exit', onExit);
    };
    stream.on('data', onData);
    stream.on('exit', onExit);
  });
}
