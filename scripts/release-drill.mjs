#!/usr/bin/env node
/**
 * Fresh-host drill from release artifacts only.
 *
 *   node scripts/release-drill.mjs [--staging release] [--restore] [--upgrade] [--keep] [--directory <dir>]
 *
 * It creates a clean host directory containing only the release bundle
 * (checksummed artifacts, MANIFEST.json, SHA256SUMS), verifies the checksums and
 * provenance, loads the image archive, and starts Compose with the release
 * overlay and `--no-build`. It then runs an API acceptance, a backup/verify (and
 * optionally upgrade and restore), and tears everything down.
 *
 * This is a same-host clean-directory drill with isolated containers and
 * volumes. It is NOT a fresh physical host and is reported as such.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const root = resolve(import.meta.dirname, '..');
const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    staging: { type: 'string', default: 'release' },
    restore: { type: 'boolean', default: false },
    upgrade: { type: 'boolean', default: false },
    keep: { type: 'boolean', default: false },
    directory: { type: 'string' },
    timeout: { type: 'string', default: '240' },
  },
});

const staging = resolve(root, values.staging);
const manifest = JSON.parse(readFileSync(join(staging, 'MANIFEST.json'), 'utf8'));
const version = manifest.version;
const timeoutMs = Number(values.timeout) * 1000;
const directory = values.directory === undefined ? await mkdtemp(join(tmpdir(), 'orbit-fresh-host-')) : resolve(values.directory);
await mkdir(directory, { recursive: true });
const project = `orbit-drill-${Date.now().toString(36)}`;
const report = {
  passed: false,
  generatedAt: new Date().toISOString(),
  version,
  manifestGitSha: manifest.git.sha,
  environment: {
    sameHostCleanDirectory: true,
    physicalHost: false,
    containerIsolation: true,
    composeProject: project,
    httpPort: null,
  },
  steps: [],
  acceptance: null,
  backup: null,
  restore: null,
};
const startedAt = Date.now();

function step(name, detail) {
  report.steps.push({ name, passed: true, ...(detail === undefined ? {} : { detail }) });
  console.log(`ok ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`);
}

function compose(args, options = {}) {
  const output = execFileSync(
    'docker',
    [
      'compose',
      '--project-name',
      project,
      '--env-file',
      join(directory, '.env'),
      '-f',
      join(directory, 'compose.yaml'),
      '-f',
      join(directory, 'compose.release.yaml'),
      ...args,
    ],
    { cwd: directory, encoding: 'utf8', stdio: options.capture ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'inherit', 'inherit'], maxBuffer: 32 * 1024 * 1024 },
  );
  return options.capture ? output : '';
}

/** Parses the last JSON value in command output (the ops CLI may pretty-print it). */
function lastJson(text) {
  const start = text.lastIndexOf('\n{');
  const from = start === -1 ? text.indexOf('{') : start + 1;
  if (from === -1) throw new Error('Command output contains no JSON.');
  return JSON.parse(text.slice(from).trim());
}

async function freePort() {
  return await new Promise((done, fail) => {
    const server = createServer();
    server.on('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => done(address.port));
    });
  });
}

async function waitFor(label, check) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await check()) return;
    } catch {
      // Not ready yet: retry until the deadline.
    }
    await new Promise((done) => setTimeout(done, 2_000));
  }
  throw new Error(`${label} did not become ready within ${timeoutMs}ms`);
}

function cookieFrom(headers) {
  const setCookie = headers.get('set-cookie');
  if (!setCookie) throw new Error('Login returned no session cookie.');
  return setCookie.split(';')[0];
}

const baseUrl = `http://127.0.0.1:${await freePort()}`;
report.environment.httpPort = Number(new URL(baseUrl).port);

async function api(path, options = {}) {
  const { method = 'GET', cookie, body, headers = {} } = options;
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(cookie ? { cookie } : {}), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await response.text();
  return { status: response.status, ok: response.ok, json: text.length > 0 ? JSON.parse(text) : null, headers: response.headers };
}

async function login(email, password) {
  const response = await api('/api/auth/login', { method: 'POST', body: { email, password } });
  if (!response.ok) throw new Error(`Login failed with HTTP ${response.status}`);
  return cookieFrom(response.headers);
}

const adminEmail = 'admin@example.com';
const adminPassword = randomBytes(16).toString('hex');
let failure = null;

try {
  // 1. A clean host directory containing only the release bundle.
  for (const name of readdirSync(staging)) await copyFile(join(staging, name), join(directory, name));
  await writeFile(
    join(directory, '.env'),
    [
      'POSTGRES_USER=orbit',
      'POSTGRES_DB=orbit',
      `POSTGRES_PASSWORD=${randomBytes(24).toString('hex')}`,
      `ORBIT_ADMIN_EMAIL=${adminEmail}`,
      `ORBIT_ADMIN_PASSWORD=${adminPassword}`,
      `ORBIT_SESSION_SECRET=${randomBytes(32).toString('hex')}`,
      'ORBIT_AGENT_MODE=fake',
      `ORBIT_RELEASE_VERSION=${version}`,
      `ORBIT_HTTP_PORT=${report.environment.httpPort}`,
      '',
    ].join('\n'),
    { mode: 0o600 },
  );
  step('host directory prepared', { files: readdirSync(directory).length, secretsPrinted: false });

  // 2. Integrity: checksums and provenance from the manifest.
  const checksumOutput = execFileSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: directory, encoding: 'utf8' });
  step('checksums verified', { files: checksumOutput.split('\n').filter((line) => line.endsWith(': OK')).length });
  execFileSync(process.execPath, [join(root, 'scripts', 'release.mjs'), 'verify', '--staging', directory, '--allow-ancestor'], { cwd: root, stdio: 'inherit' });
  step('manifest provenance verified', { gitSha: manifest.git.sha.slice(0, 12) });

  // 3. Immutable images: load the archive and compare every id with the manifest.
  const imageArchive = manifest.artifacts.find((artifact) => artifact.kind === 'image-archive');
  if (imageArchive === undefined) throw new Error('The manifest has no image archive.');
  execFileSync('docker', ['load', '-i', join(directory, imageArchive.name)], { stdio: 'inherit' });
  for (const image of manifest.images) {
    const id = execFileSync('docker', ['image', 'inspect', '--format', '{{.Id}}', image.tag], { encoding: 'utf8' }).trim();
    if (id !== image.id) throw new Error(`Loaded image ${image.tag} is ${id}, the manifest records ${image.id}`);
  }
  step('images loaded and pinned', { images: manifest.images.map((image) => image.tag) });

  // 4. Start from artifacts only: no build, no pull.
  compose(['up', '--no-build', '-d']);
  step('compose up --no-build', { services: 'postgres, migrate, api, worker, web' });
  await waitFor('readiness', async () => (await fetch(`${baseUrl}/health/ready`)).ok);
  const ready = await (await fetch(`${baseUrl}/health/ready`)).json();
  const web = await fetch(`${baseUrl}/`);
  if (!web.ok) throw new Error(`Web origin returned HTTP ${web.status}`);
  step('health and web origin', { ready, web: web.status });

  // The installed worker image must run the supported fa CLI and its preflight
  // matrix; this makes no model call and needs no provider credential.
  const faPreflight = compose(['exec', '-T', 'worker', 'node', 'scripts/fa-preflight.mjs'], { capture: true });
  step('worker fa preflight', { result: faPreflight.trim().split('\n').at(-1) ?? '' });

  // 5. API acceptance against the installed release.
  const cookie = await login(adminEmail, adminPassword);
  const project = await api('/api/projects', { method: 'POST', cookie, body: { name: `rc-${Date.now()}` } });
  if (!project.ok) throw new Error(`Project creation failed with HTTP ${project.status}`);
  const projectId = project.json.project.id;
  const story = await api(`/api/projects/${projectId}/stories`, {
    method: 'POST',
    cookie,
    body: {
      title: 'Release candidate acceptance',
      description: 'Prove the installed release artifact end to end.',
      acceptanceCriteria: 'Gates and review pass, a human approves, and the merge is recorded.',
    },
  });
  if (!story.ok) throw new Error(`Story creation failed with HTTP ${story.status}`);
  const storyId = story.json.story.id;
  const idempotencyKey = `rc-${Date.now()}`;
  const dispatch = await api(`/api/stories/${storyId}/runs`, { method: 'POST', cookie, headers: { 'idempotency-key': idempotencyKey } });
  if (!dispatch.ok) throw new Error(`Dispatch failed with HTTP ${dispatch.status}`);
  const runId = dispatch.json.run.id;
  const replay = await api(`/api/stories/${storyId}/runs`, { method: 'POST', cookie, headers: { 'idempotency-key': idempotencyKey } });
  const statusSequence = [dispatch.json.run.status];
  const deadline = Date.now() + 120_000;
  let run = dispatch.json.run;
  while (run.status !== 'AWAITING_APPROVAL') {
    if (Date.now() > deadline) throw new Error(`Run ${runId} did not reach AWAITING_APPROVAL (last ${run.status})`);
    if (run.status === 'FAILED') throw new Error(`Run ${runId} failed: ${run.error ?? 'unknown error'}`);
    await new Promise((done) => setTimeout(done, 1_000));
    const current = await api(`/api/runs/${runId}`, { cookie });
    if (!current.ok) throw new Error(`Run read failed with HTTP ${current.status}`);
    run = current.json.run;
    if (statusSequence.at(-1) !== run.status) statusSequence.push(run.status);
  }
  const approvedCommitSha = run.commitSha;
  const denied = await api(`/api/runs/${runId}/merge`, { method: 'POST', cookie, body: { commitSha: approvedCommitSha } });
  if (denied.ok) throw new Error('Merge was allowed before human approval.');
  const approval = await api(`/api/runs/${runId}/approval`, { method: 'POST', cookie, body: { commitSha: approvedCommitSha } });
  if (!approval.ok) throw new Error(`Approval failed with HTTP ${approval.status}`);
  const merge = await api(`/api/runs/${runId}/merge`, { method: 'POST', cookie, body: { commitSha: approvedCommitSha } });
  if (!merge.ok || merge.json.run.status !== 'MERGED') throw new Error(`Merge failed with HTTP ${merge.status}`);
  report.acceptance = {
    projectId,
    storyId,
    runId,
    statusSequence,
    idempotentReplay: replay.json?.idempotentReplay === true,
    approvedCommitSha,
    mergedCommitSha: merge.json.run.mergedCommitSha,
    mergeDeniedBeforeApproval: denied.status,
  };
  step('acceptance', { run: runId, statuses: statusSequence.join(' -> '), merged: merge.json.run.mergedCommitSha.slice(0, 12) });

  // 6. Backup and verify the running deployment.
  const backup = lastJson(compose(['--profile', 'ops', 'run', '--rm', 'ops', 'npm', 'run', 'db:backup'], { capture: true }));
  compose(['--profile', 'ops', 'run', '--rm', 'ops', 'npm', 'run', 'db:verify-backup', '--', '--backup', backup.backup], { capture: true });
  const status = lastJson(compose(['--profile', 'ops', 'run', '--rm', 'ops', 'npm', 'run', 'ops:status'], { capture: true }));
  report.backup = { path: backup.backup.replace(/^.*\/(backup-[^/]+)$/, '$1'), verified: true, alerts: status.alerts?.length ?? 0 };
  step('backup and verify', report.backup);

  // 7. Optional upgrade path (no pending migrations on a fresh install).
  if (values.upgrade) {
    const upgrade = lastJson(compose(['--profile', 'ops', 'run', '--rm', 'ops', 'npm', 'run', 'db:upgrade'], { capture: true }));
    step('upgrade', { schema: upgrade.schema, compatibility: upgrade.compatibility });
  }

  // 8. Optional restore into the same stack, then prove the data survived.
  if (values.restore) {
    compose(['stop', 'api', 'worker', 'web']);
    const restored = lastJson(
      compose(['--profile', 'ops', 'run', '--rm', 'ops', 'npm', 'run', 'db:restore', '--', '--backup', backup.backup, '--replace'], { capture: true }),
    );
    compose(['up', '--no-build', '-d']);
    await waitFor('readiness after restore', async () => (await fetch(`${baseUrl}/health/ready`)).ok);
    const cookieAfter = await login(adminEmail, adminPassword);
    const projects = await api('/api/projects', { cookie: cookieAfter });
    if (!projects.ok || !projects.json.projects.some((entry) => entry.id === projectId))
      throw new Error('The restored deployment lost the acceptance project.');
    report.restore = { restored: restored.restored, projectPresent: true };
    step('restore', { restored: true, projectPresent: true });
  }

  report.passed = true;
} catch (error) {
  failure = error instanceof Error ? error.message : String(error);
  report.error = failure;
  console.error(`FAIL ${failure}`);
} finally {
  report.durationMs = Date.now() - startedAt;
  await mkdir(join(root, 'reports'), { recursive: true });
  await writeFile(join(root, 'reports', 'release-drill.json'), `${JSON.stringify(report, null, 2)}\n`);
  if (values.keep) {
    console.log(`Kept the drill deployment ${project} in ${directory} (docker compose --project-name ${project} ... down -v).`);
  } else {
    try {
      compose(['down', '-v', '--remove-orphans']);
    } catch (error) {
      console.error(`Cleanup warning: ${error instanceof Error ? error.message : String(error)}`);
    }
    await rm(directory, { recursive: true, force: true });
  }
  console.log(`Report: reports/release-drill.json (${report.passed ? 'passed' : 'failed'})`);
  if (!report.passed) process.exitCode = 1;
}
