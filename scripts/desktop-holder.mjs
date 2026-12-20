/**
 * Long-running desktop backend used by `desktop-smoke.mjs --recovery`.
 *
 * It behaves like a real Orbit window session: starts the backend, creates a
 * project and stays alive until it is killed. The smoke then SIGKILLs it to
 * reproduce a crash and proves the next start reclaims the detached children.
 */
import { expectOk, createDesktopBackend, login } from './desktop-smoke-lib.mjs';

const argumentsList = process.argv.slice(2);
const userDataIndex = argumentsList.indexOf('--user-data');
if (userDataIndex < 0 || !argumentsList[userDataIndex + 1]) throw new Error('holder requires --user-data <directory>');
const userData = argumentsList[userDataIndex + 1];
const bundled = argumentsList.includes('--bundled');

const backend = createDesktopBackend({ userData, bundled });
const status = await backend.start();
if (status.phase !== 'ready' || !status.uiUrl) throw new Error(`backend not ready: ${JSON.stringify(status)}`);
const { cookie } = await login(status.uiUrl, userData);
const project = await expectOk(status.uiUrl, '/api/projects', { method: 'POST', cookie, body: { name: 'Desktop recovery project' } });

process.on('SIGTERM', () => {
  void backend.stop().finally(() => process.exit(0));
});
process.on('SIGINT', () => {
  void backend.stop().finally(() => process.exit(0));
});

console.log(`READY ${userData} ${project.project.id}`);
setInterval(() => undefined, 1_000);
