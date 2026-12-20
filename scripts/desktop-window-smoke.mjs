/**
 * Real Electron window smoke for the desktop app.
 *
 * Launches the Electron shell (or a packaged executable via
 * ORBIT_DESKTOP_WINDOW_TARGET) under the current display - use
 * `xvfb-run -a node scripts/desktop-window-smoke.mjs` on a headless host -
 * with an isolated XDG_CONFIG_HOME. It inspects the live renderer over the
 * Chrome DevTools Protocol instead of adding test hooks to production code:
 *
 * - the window really loaded the loopback UI origin and rendered the app,
 *   including Ant Design's runtime CSS-in-JS styles;
 * - the renderer has no require/process/module and only the three-method
 *   orbitDesktop bridge, and no secret from settings.json is visible to it;
 * - the proxied API is reachable from the renderer, and the backend reports
 *   the API and worker as running;
 * - a second launch on the same userData (the upgrade path) keeps the project
 *   created by the first launch and the settings file byte-for-byte;
 * - a graceful quit stops embedded PostgreSQL and leaves no orphan process.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { assert, assertPersisted, exerciseWorkflow, findProcesses, waitFor } from './desktop-smoke-lib.mjs';

const appPath = fileURLToPath(new URL('../apps/desktop', import.meta.url));
const defaultElectron = fileURLToPath(new URL('../node_modules/electron/dist/electron', import.meta.url));
const target = process.env.ORBIT_DESKTOP_WINDOW_TARGET;
const executable = target ? resolve(target) : defaultElectron;
if (!existsSync(executable)) {
  throw new Error(`Electron is not installed at ${executable}. Run: node node_modules/electron/install.js`);
}
const runs = Number(process.env.ORBIT_DESKTOP_WINDOW_RUNS ?? '2');
const useSandbox = process.env.ORBIT_DESKTOP_WINDOW_SANDBOX === '1';
const workflowMode = process.env.ORBIT_DESKTOP_WINDOW_WORKFLOW === '1';

function listen(server, host, port) {
  return new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen({ port, host, exclusive: true }, () => resolveListen());
  });
}

function close(server) {
  return new Promise((resolveClose) => server.close(() => resolveClose())).catch(() => undefined);
}

/**
 * Reserves one port that is free on both loopback families. The IPv4 socket
 * stays open while IPv6 is probed, so a port that another process holds on ::1
 * only is rejected instead of being handed to embedded PostgreSQL.
 */
async function reserveFreePort() {
  for (;;) {
    const v4 = createServer();
    await listen(v4, '127.0.0.1', 0);
    const address = v4.address();
    if (address === null || typeof address === 'string') throw new Error('no TCP address');
    const port = address.port;
    const v6 = createServer();
    try {
      await listen(v6, '::1', port);
    } catch (error) {
      await close(v6);
      if (error?.code === 'EADDRINUSE' || error?.code === 'EACCES') {
        await close(v4);
        continue;
      }
      // No IPv6 loopback on this host: an IPv4-only reservation is enough.
    }
    return {
      port,
      release: async () => {
        await close(v6);
        await close(v4);
      },
    };
  }
}

/** Reserves several distinct ports at once, then releases them for the app. */
async function freePorts(count) {
  const reservations = [];
  try {
    while (reservations.length < count) reservations.push(await reserveFreePort());
    return reservations.map((reservation) => reservation.port);
  } finally {
    await Promise.all(reservations.map((reservation) => reservation.release()));
  }
}

class Cdp {
  #pending = new Map();
  #nextId = 1;

  constructor(ws) {
    this.ws = ws;
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data));
      const pending = this.#pending.get(message.id);
      if (!pending) return;
      this.#pending.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message));
      else pending.resolve(message.result);
    });
  }

  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolveOpen, reject) => {
      ws.addEventListener('open', resolveOpen, { once: true });
      ws.addEventListener('error', () => reject(new Error(`Could not connect to ${url}`)), { once: true });
    });
    return new Cdp(ws);
  }

  send(method, params = {}) {
    const id = this.#nextId++;
    return new Promise((resolveMessage, reject) => {
      this.#pending.set(id, { resolve: resolveMessage, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    this.ws.close();
  }
}

async function waitForPageTarget(port, { timeoutMs = 90_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastSeen = 'no DevTools response';
  while (Date.now() < deadline) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      lastSeen = targets.map((candidate) => `${candidate.type} ${candidate.url}`).join('; ') || 'empty target list';
      const page = targets.find((candidate) => candidate.type === 'page' && String(candidate.url).startsWith('http://127.0.0.1'));
      if (page) return page;
    } catch (error) {
      lastSeen = `DevTools endpoint error: ${error instanceof Error ? error.message : String(error)}`;
    }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`The Electron window did not load a loopback page within ${timeoutMs}ms. Last targets: ${lastSeen}`);
}

async function evaluate(cdp, expression) {
  const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(`Renderer evaluation failed: ${result.exceptionDetails.text ?? 'unknown error'}`);
  return result.result.value;
}

function redact(text) {
  return text
    .replaceAll(/postgresql:\/\/[^\s"']+/g, 'postgresql://[REDACTED]')
    .replaceAll(/orbit_session=[^;\s]+/g, 'orbit_session=[REDACTED]')
    .replaceAll(/(password|secret)(["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, '$1$2[REDACTED]');
}

const PROBE_EXPRESSION = `(async () => {
  const bridge = window.orbitDesktop;
  return {
    href: location.href,
    origin: location.origin,
    title: document.title,
    rootChildren: document.getElementById('root')?.children.length ?? 0,
    appFont: document.querySelector('.ant-app') ? getComputedStyle(document.querySelector('.ant-app')).fontFamily : null,
    primaryButton: (() => {
      const element = document.querySelector('.ant-btn-primary');
      if (!element) return null;
      const style = getComputedStyle(element);
      return { backgroundColor: style.backgroundColor, borderRadius: style.borderRadius, height: style.height };
    })(),
    bodyText: (document.body?.innerText ?? '').slice(0, 500),
    requireType: typeof require,
    processType: typeof process,
    moduleType: typeof module,
    bridgeKeys: bridge ? Object.keys(bridge).sort() : [],
    status: bridge ? await bridge.getStatus() : null,
    health: await fetch('/health/ready').then((response) => response.status).catch(() => -1),
  };
})()`;

/** The page target exists before React has mounted, so poll until the UI and backend are ready. */
async function waitForProbe(cdp, { timeoutMs = 90_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let probe = await evaluate(cdp, PROBE_EXPRESSION);
  while (Date.now() < deadline && !(probe.rootChildren > 0 && probe.status?.phase === 'ready' && probe.primaryButton)) {
    await new Promise((done) => setTimeout(done, 500));
    probe = await evaluate(cdp, PROBE_EXPRESSION);
  }
  return probe;
}

async function findUserData(configHome) {
  const candidates = [];
  const search = async (directory, depth) => {
    if (depth > 4) return;
    for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isDirectory()) continue;
      const path = join(directory, entry.name);
      if (entry.name === 'data' || entry.name === 'logs') continue;
      try {
        await readFile(join(path, 'settings.json'));
        candidates.push(path);
      } catch {
        await search(path, depth + 1);
      }
    }
  };
  await search(configHome, 0);
  assert(candidates.length === 1, `expected exactly one Orbit userData directory under ${configHome}, found ${candidates.length}`);
  return candidates[0];
}

async function api(base, path, options = {}) {
  const { method = 'GET', cookie, body } = options;
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  return { response, json: text ? JSON.parse(text) : undefined };
}

async function login(base, userData) {
  const settings = JSON.parse(await readFile(join(userData, 'settings.json'), 'utf8'));
  const { response, json } = await api(base, '/api/auth/login', { method: 'POST', body: { email: settings.adminEmail, password: settings.adminPassword } });
  assert(response.status === 200, `renderer-origin login failed: HTTP ${response.status}`);
  const cookie = (response.headers.get('set-cookie') ?? '').split(';')[0];
  assert(cookie.startsWith('orbit_session='), 'login did not set the session cookie');
  return { cookie, settings, user: json.user };
}

const configHome = await mkdtemp(join(tmpdir(), 'orbit-window-smoke-'));
const settingsHashes = [];
let projectId;
let workflow;

try {
  for (let run = 1; run <= runs; run += 1) {
    const [debugPort, apiPort, workerPort, postgresPort] = await freePorts(4);
    const args = [appPath, `--remote-debugging-port=${debugPort}`, ...(useSandbox ? [] : ['--no-sandbox'])];
    if (target) args.splice(0, 1); // a packaged executable takes only Chromium switches
    const child = spawn(executable, args, {
      env: {
        ...process.env,
        XDG_CONFIG_HOME: configHome,
        ORBIT_AGENT_MODE: 'fake',
        // The desktop backend validates these again (both loopback families),
        // so a busy port fails with an actionable message instead of a race.
        ORBIT_DESKTOP_API_PORT: String(apiPort),
        ORBIT_DESKTOP_WORKER_PORT: String(workerPort),
        ORBIT_DESKTOP_POSTGRES_PORT: String(postgresPort),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    let stdout = '';
    let spawnError;
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 20_000) stderr = stderr.slice(-20_000);
    });
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      if (stdout.length > 20_000) stdout = stdout.slice(-20_000);
    });
    child.on('error', (error) => {
      spawnError = error;
    });

    let cdp;
    let quitFailure;
    try {
      let page;
      try {
        page = await waitForPageTarget(debugPort);
      } catch (error) {
        throw new Error(
          [
            error instanceof Error ? error.message : String(error),
            spawnError ? `--- Spawn error ---\n${spawnError.message}` : '',
            `--- Electron stderr (tail) ---\n${redact(stderr).slice(-4_000)}`,
            `--- Electron stdout (tail) ---\n${redact(stdout).slice(-4_000)}`,
          ]
            .filter(Boolean)
            .join('\n'),
        );
      }
      cdp = await Cdp.connect(page.webSocketDebuggerUrl);
      const origin = new URL(page.url).origin;

      const probe = await waitForProbe(cdp);

      assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(probe.origin), `window did not load the loopback UI origin: ${probe.href}`);
      assert(probe.rootChildren > 0, 'the renderer did not render the Orbit UI');
      assert(/system-ui/.test(probe.appFont ?? ''), `the renderer blocked Ant Design runtime styles (font: ${probe.appFont})`);
      assert(
        probe.primaryButton?.borderRadius === '8px' && probe.primaryButton?.height === '36px',
        `the renderer blocked Ant Design runtime styles (button: ${JSON.stringify(probe.primaryButton)})`,
      );
      assert(probe.requireType === 'undefined', `renderer exposes require (${probe.requireType})`);
      assert(probe.processType === 'undefined', `renderer exposes process (${probe.processType})`);
      assert(probe.moduleType === 'undefined', `renderer exposes module (${probe.moduleType})`);
      assert(
        JSON.stringify(probe.bridgeKeys) === JSON.stringify(['getStatus', 'onStatus', 'retry']),
        `unexpected preload bridge: ${probe.bridgeKeys.join(',')}`,
      );
      assert(probe.status?.phase === 'ready', `backend phase is ${probe.status?.phase}: ${probe.status?.message}`);
      const services = (probe.status.services ?? []).map((service) => `${service.name}:${service.state}`).sort();
      assert(JSON.stringify(services) === JSON.stringify(['api:running', 'worker:running']), `unexpected services: ${services.join(',')}`);
      assert(probe.health === 200, `the API is not reachable through the UI origin from the renderer (HTTP ${probe.health})`);
      console.log(`PASS window loaded ${origin} with the Orbit UI and a ready backend (run ${run}/${runs})`);

      const userData = await findUserData(configHome);
      const session = await login(origin, userData);
      for (const secret of [session.settings.adminPassword, session.settings.sessionSecret, session.settings.databasePassword]) {
        assert(!JSON.stringify(probe).includes(secret), 'a settings secret reached the renderer');
      }
      console.log('PASS renderer isolation: no Node globals, three-method bridge, no settings secret in the renderer');

      const settingsRaw = await readFile(join(userData, 'settings.json'), 'utf8');
      settingsHashes.push(createHash('sha256').update(settingsRaw).digest('hex'));

      if (run === 1 && workflowMode) {
        workflow = await exerciseWorkflow(origin, session.cookie);
      } else if (run === 1) {
        const { response, json } = await api(origin, '/api/projects', { method: 'POST', cookie: session.cookie, body: { name: 'Window smoke project' } });
        assert(response.status === 201, `project creation failed: HTTP ${response.status}`);
        projectId = json.project.id;
        console.log(`PASS project created from the real window session (${projectId})`);
      } else if (workflowMode) {
        await assertPersisted(origin, session.cookie, workflow);
      } else {
        const { response, json } = await api(origin, `/api/projects/${projectId}`, { cookie: session.cookie });
        assert(response.status === 200 && json.project.id === projectId, 'the project from the first launch did not survive the upgrade relaunch');
        console.log('PASS upgrade relaunch preserved userData, settings and the project');
      }
      assert(
        settingsHashes.every((hash) => hash === settingsHashes[0]),
        'settings.json changed between launches',
      );
    } finally {
      cdp?.close();
      child.kill('SIGTERM');
      const exited = await Promise.race([
        new Promise((done) => child.once('exit', () => done(true))),
        new Promise((done) => setTimeout(() => done(false), 45_000)),
      ]);
      if (!exited) {
        child.kill('SIGKILL');
        quitFailure = new Error(`The Electron app did not quit within 45s.\n${stderr.slice(-4_000)}`);
      } else {
        const userData = await findUserData(configHome);
        await waitFor(async () => (await findProcesses(join(userData, 'data/postgres'))).length === 0, {
          label: 'embedded PostgreSQL to stop after quitting',
          timeoutMs: 30_000,
        });
        console.log('PASS graceful quit stopped embedded PostgreSQL without leaving orphans');
      }
    }
    if (quitFailure) throw quitFailure;
  }
} finally {
  await rm(configHome, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
