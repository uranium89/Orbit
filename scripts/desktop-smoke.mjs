/**
 * Desktop backend smoke and acceptance path.
 *
 * Runs the same DesktopBackend the Electron main process uses - embedded
 * PostgreSQL, migrations, API, worker and the local UI origin - without
 * Electron or Docker, then:
 *
 * 1. completes the fake-agent acceptance path: login -> project/story ->
 *    dispatch -> gates/review -> human approval -> merge;
 * 2. restarts on the same userData (the upgrade path) and proves settings are
 *    untouched and the merged run, project and story are still there;
 * 3. with `--recovery`, SIGKILLs a holder instance and proves the next start
 *    reclaims the orphaned PostgreSQL/API/worker processes without data loss.
 *
 * Usage: node scripts/desktop-smoke.mjs [--bundled] [--recovery]
 */
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  assert,
  assertPersisted,
  createDesktopBackend,
  exerciseWorkflow,
  expectOk,
  findProcesses,
  isAlive,
  login,
  waitFor,
  waitForLine,
} from './desktop-smoke-lib.mjs';

const bundled = process.argv.includes('--bundled');
const recovery = process.argv.includes('--recovery');
const keepData = process.argv.includes('--keep-data');

async function recoveryScenario() {
  if (process.platform !== 'linux') {
    console.log('SKIP forced-restart recovery: it inspects /proc and only runs on Linux.');
    return;
  }
  const userData = await mkdtemp(join(tmpdir(), 'orbit-desktop-recovery-'));
  const holderScript = fileURLToPath(new URL('./desktop-holder.mjs', import.meta.url));
  const holder = spawn(process.execPath, [holderScript, '--user-data', userData, ...(bundled ? ['--bundled'] : [])], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let backend;
  try {
    const [, , projectId] = await waitForLine(holder.stdout, /^READY (\S+) (\S+)$/, { label: 'the holder backend' });
    const runtime = JSON.parse(await readFile(join(userData, 'runtime.json'), 'utf8'));
    const recordedPids = runtime.services.map((service) => service.pid);
    const postmasterPid = Number.parseInt((await readFile(join(userData, 'data/postgres/postmaster.pid'), 'utf8')).split('\n')[0], 10);
    assert(recordedPids.length === 2, `expected API and worker pids in runtime.json, got ${recordedPids.length}`);

    holder.kill('SIGKILL');
    await new Promise((done) => holder.once('exit', done));

    const orphans = await findProcesses(join(userData, 'data/postgres'));
    assert(orphans.length >= 1, 'the forced crash did not leave an orphaned PostgreSQL process to reclaim');
    console.log(`PASS forced crash left ${orphans.length} orphaned PostgreSQL process(es) and ${recordedPids.length} recorded child pid(s)`);

    backend = createDesktopBackend({ userData, bundled });
    const status = await backend.start();
    assert(status.phase === 'ready' && status.uiUrl, `recovered backend not ready: ${JSON.stringify(status)}`);
    const { cookie } = await login(status.uiUrl, userData);
    const project = await expectOk(status.uiUrl, `/api/projects/${projectId}`, { cookie });
    assert(project.project.id === projectId, 'the project created before the crash was lost');
    for (const pid of [...recordedPids, postmasterPid]) assert(!isAlive(pid), `orphaned process ${pid} survived recovery`);
    console.log('PASS forced restart reclaimed the orphans and preserved the database');
  } finally {
    if (backend) await backend.stop();
    if (holder.exitCode === null && holder.signalCode === null) holder.kill('SIGKILL');
    await waitFor(async () => (await findProcesses(join(userData, 'data/postgres'))).length === 0, {
      label: 'all PostgreSQL processes to stop',
    });
    await rm(userData, { recursive: true, force: true });
  }
}

const userData = await mkdtemp(join(tmpdir(), 'orbit-desktop-smoke-'));
let backend;
try {
  backend = createDesktopBackend({ userData, bundled });
  let status = await backend.start();
  assert(status.phase === 'ready' && status.uiUrl, `backend not ready: ${JSON.stringify(status)}`);
  const firstOrigin = status.uiUrl;
  const ready = await fetch(`${firstOrigin}/health/ready`);
  assert(ready.ok, `API readiness failed: HTTP ${ready.status}`);
  console.log(`PASS API ready through the desktop UI origin (${firstOrigin})`);

  const first = await login(firstOrigin, userData);
  console.log('PASS admin login over the proxied API');
  const workflow = await exerciseWorkflow(firstOrigin, first.cookie);

  await backend.stop();
  backend = undefined;
  console.log('PASS desktop backend stopped without leaving the stack running');

  // The upgrade path: a new app process with the same userData directory.
  backend = createDesktopBackend({ userData, bundled });
  status = await backend.start();
  assert(status.phase === 'ready' && status.uiUrl, `backend did not restart: ${JSON.stringify(status)}`);
  const second = await login(status.uiUrl, userData);
  assert(JSON.stringify(second.settings) === JSON.stringify(first.settings), 'settings.json changed across the restart');
  await assertPersisted(status.uiUrl, second.cookie, workflow);
  await backend.stop();
  backend = undefined;
  console.log('PASS desktop backend stopped cleanly after the restart');
} finally {
  if (backend) await backend.stop();
  if (recovery) await recoveryScenario();
  if (!keepData) await rm(userData, { recursive: true, force: true });
  else console.log(`Kept the desktop data directory for inspection: ${userData}`);
}
