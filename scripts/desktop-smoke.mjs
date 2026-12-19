/**
 * Headless smoke for the desktop backend.
 *
 * It runs the same DesktopBackend the Electron main process uses - embedded
 * PostgreSQL, migrations, API, worker and the local UI origin - without
 * Electron itself. It then logs in over the UI origin and creates a project
 * and a story, which is the acceptance path that must work without Docker or
 * Compose. Electron-under-xvfb is documented separately in
 * apps/desktop/README.md.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DesktopBackend } from '../apps/desktop/src/backend.ts';

const bundled = process.argv.includes('--bundled');
const userData = await mkdtemp(join(tmpdir(), 'orbit-desktop-smoke-'));
const appPath = fileURLToPath(new URL('../apps/desktop', import.meta.url));
const repositoryRoot = fileURLToPath(new URL('..', import.meta.url));
const layout = bundled
  ? {
      backendRoot: join(appPath, 'dist/backend'),
      apiEntry: join(appPath, 'dist/backend/api.mjs'),
      workerEntry: join(appPath, 'dist/backend/worker.mjs'),
      migrateEntry: join(appPath, 'dist/backend/migrate.mjs'),
      webRoot: join(repositoryRoot, 'apps/web/dist'),
    }
  : undefined;
const backend = new DesktopBackend({
  userData,
  appPath,
  resourcesPath: '',
  isPackaged: false,
  ...(layout ? { layout } : {}),
  onLog: (entry) => {
    if (entry.stream === 'stderr') console.error(entry.message);
  },
});

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

try {
  const status = await backend.start();
  assert(status.phase === 'ready' && status.uiUrl, `backend not ready: ${JSON.stringify(status)}`);
  const base = status.uiUrl;

  const ready = await fetch(`${base}/health/ready`);
  assert(ready.ok, `API readiness failed: HTTP ${ready.status}`);
  console.log(`PASS API ready through the desktop UI origin (${base})`);

  const settings = JSON.parse(await readFile(join(userData, 'settings.json'), 'utf8'));
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: settings.adminEmail, password: settings.adminPassword }),
  });
  assert(login.status === 200, `login failed: HTTP ${login.status} ${await login.text()}`);
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
  assert(cookie.startsWith('orbit_session='), 'login did not set the session cookie');
  console.log('PASS admin login over the proxied API');

  const projectResponse = await fetch(`${base}/api/projects`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: 'Desktop smoke project' }),
  });
  if (projectResponse.status !== 201) throw new Error(`project creation failed: HTTP ${projectResponse.status} ${await projectResponse.text()}`);
  const { project } = await projectResponse.json();
  console.log(`PASS project created (${project.id})`);

  const storyResponse = await fetch(`${base}/api/projects/${project.id}/stories`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({
      title: 'Desktop smoke story',
      description: 'Created without Docker or Compose.',
      acceptanceCriteria: 'The desktop backend serves the UI origin and the API.',
    }),
  });
  if (storyResponse.status !== 201) throw new Error(`story creation failed: HTTP ${storyResponse.status} ${await storyResponse.text()}`);
  const { story } = await storyResponse.json();
  console.log(`PASS story created (${story.id})`);
} finally {
  await backend.stop();
  await rm(userData, { recursive: true, force: true });
}
console.log('PASS desktop backend stopped without leaving the stack running');
