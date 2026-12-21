import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { chromium } from '@playwright/test';

const execFileAsync = promisify(execFile);

/**
 * End-to-end smoke of the HTTPS reverse-proxy profile.
 *
 * It generates an ephemeral self-signed certificate and throwaway credentials
 * in a temporary directory (never committed, never printed), starts the
 * production Compose model, and verifies through the TLS ingress:
 *
 * - readiness is reachable through the proxy;
 * - HSTS and the other security headers are present, with scripts strict and
 *   inline styles allowed only for Radix's inline positioning styles;
 * - a real Chromium page over HTTPS is actually styled by the compiled
 *   Tailwind stylesheet and reports no CSP violations on login and projects;
 * - the session cookie is Secure/HttpOnly/SameSite=Strict;
 * - plain HTTP is not published to the host.
 *
 * The stack is always torn down, including its volumes.
 */
const httpsPort = process.env.ORBIT_HTTPS_PORT ?? '18443';
const origin = `https://127.0.0.1:${httpsPort}`;
const temporary = await mkdtemp(join(tmpdir(), 'orbit-production-smoke-'));
const certificate = join(temporary, 'cert.pem');
const key = join(temporary, 'key.pem');
const adminEmail = 'production-smoke@example.com';
const adminPassword = `smoke-${Date.now()}-admin-password`;
const sessionSecret = `smoke-${Date.now()}-session-secret-32-characters`;
const postgresPassword = `smoke-${Date.now()}-postgres-password`;

const environment = {
  ...process.env,
  POSTGRES_PASSWORD: postgresPassword,
  ORBIT_ADMIN_EMAIL: adminEmail,
  ORBIT_ADMIN_PASSWORD: adminPassword,
  ORBIT_SESSION_SECRET: sessionSecret,
  ORBIT_PUBLIC_ORIGIN: origin,
  ORBIT_TLS_CERT_FILE: certificate,
  ORBIT_TLS_KEY_FILE: key,
  ORBIT_HTTPS_BIND: '127.0.0.1',
  ORBIT_HTTPS_PORT: httpsPort,
  ORBIT_AGENT_MODE: 'fake',
  ORBIT_HTTP_PORT: '18080',
};

const project = `orbit-production-smoke-${process.pid}-${Date.now()}`;
const compose = ['compose', '--project-name', project, '-f', 'compose.yaml', '-f', 'compose.https.yaml'];

function run(args, options = {}) {
  return execFileAsync('docker', args, { env: environment, maxBuffer: 64 * 1024 * 1024, ...options });
}

function request(path, { method = 'GET', body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const request = https.request(
      {
        host: '127.0.0.1',
        port: Number(httpsPort),
        path,
        method,
        rejectUnauthorized: false,
        headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }) },
        timeout: 10_000,
      },
      (response) => {
        let data = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          data += chunk;
        });
        response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: data }));
      },
    );
    request.on('timeout', () => request.destroy(new Error('request timed out')));
    request.on('error', reject);
    if (body !== undefined) request.write(body);
    request.end();
  });
}

function assert(condition, message) {
  if (!condition) throw new Error(`production smoke failed: ${message}`);
}

let started = false;
try {
  await execFileAsync('openssl', [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '1',
    '-subj',
    '/CN=localhost',
    '-addext',
    'subjectAltName=DNS:localhost,IP:127.0.0.1',
    '-keyout',
    key,
    '-out',
    certificate,
  ]);
  await writeFile(join(temporary, 'README'), 'ephemeral production smoke material; deleted on exit\n');

  console.log('Starting the HTTPS production profile (docker compose -f compose.yaml -f compose.https.yaml up)...');
  await run([...compose, 'up', '--build', '-d']);
  started = true;

  const deadline = Date.now() + 180_000;
  let lastError;
  let ready;
  while (Date.now() < deadline) {
    try {
      ready = await request('/health/ready');
      if (ready.status === 200) break;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  assert(ready?.status === 200, `readiness did not become reachable over HTTPS: ${lastError?.message ?? ready?.status}`);
  assert(JSON.parse(ready.body).status === 'ready', `unexpected readiness body: ${ready.body}`);
  assert(String(ready.headers['strict-transport-security']).includes('max-age=31536000'), 'missing HSTS header');
  assert(ready.headers['x-content-type-options'] === 'nosniff', `missing nosniff header (got ${JSON.stringify(ready.headers)}); body ${ready.body}`);
  const contentSecurityPolicy = String(ready.headers['content-security-policy']);
  const csp = new Map(
    contentSecurityPolicy.split(';').map((directive) => {
      const [name, ...sources] = directive.trim().split(/\s+/);
      return [name, sources.join(' ')];
    }),
  );
  assert(csp.get('default-src') === "'self'", `unexpected CSP default-src: ${contentSecurityPolicy}`);
  assert(csp.get('script-src') === "'self'", `script-src must stay strict: ${contentSecurityPolicy}`);
  assert(
    csp.get('style-src') === "'self' 'unsafe-inline'",
    `style-src must allow Radix inline positioning without weakening scripts: ${contentSecurityPolicy}`,
  );
  assert(csp.get('object-src') === "'none'", `object-src must stay none: ${contentSecurityPolicy}`);

  const login = await request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: adminEmail, password: adminPassword }),
  });
  assert(login.status === 200, `login over HTTPS returned ${login.status}: ${login.body}`);
  const setCookie = String(login.headers['set-cookie']);
  for (const attribute of ['Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/']) {
    assert(setCookie.includes(attribute), `session cookie is missing ${attribute}`);
  }
  assert(login.headers['strict-transport-security'] !== undefined, 'API response through the proxy is missing HSTS');
  assert(!login.body.includes(adminPassword), 'the login response echoed the password');

  const { stdout: portOutput } = await run([...compose, 'port', 'web', '8080']).catch(() => ({ stdout: '' }));
  assert(['', ':0'].includes(portOutput.trim()), `plain HTTP 8080 must not be published, found: ${portOutput.trim()}`);
  const { stdout: tlsPortOutput } = await run([...compose, 'port', 'web', '8443']);
  assert(tlsPortOutput.trim().endsWith(`:${httpsPort}`), `TLS 8443 must be published on ${httpsPort}, found: ${tlsPortOutput.trim()}`);

  // Browser-level check: the CSP must not block the compiled Tailwind stylesheet
  // or Radix's inline positioning styles. Header assertions alone cannot see an
  // unstyled page, which is exactly how this regression shipped before.
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const cspErrors = [];
    page.on('console', (message) => {
      if (message.type() === 'error' && /content security policy/i.test(message.text())) cspErrors.push(message.text());
    });
    await page.goto(origin, { waitUntil: 'networkidle' });

    const primary = page.getByRole('button', { name: 'Sign in' });
    await primary.waitFor({ state: 'visible', timeout: 30_000 });
    const tokens = await page.evaluate(() => {
      const root = globalThis.getComputedStyle(globalThis.document.documentElement);
      return { radius: root.getPropertyValue('--radius').trim(), background: root.backgroundColor };
    });
    assert(Number.parseFloat(tokens.radius) === 0.75, `the compiled Tailwind tokens are missing over HTTPS: ${JSON.stringify(tokens)}`);
    assert(tokens.background !== '' && tokens.background !== 'rgba(0, 0, 0, 0)', `the Tailwind canvas is unpainted over HTTPS: ${JSON.stringify(tokens)}`);
    const primaryStyle = await primary.evaluate((element) => {
      const style = globalThis.getComputedStyle(element);
      return { backgroundColor: style.backgroundColor, borderRadius: style.borderRadius, height: style.height };
    });
    assert(
      !['', 'rgba(0, 0, 0, 0)', 'rgb(239, 239, 239)'].includes(primaryStyle.backgroundColor),
      `the sign-in button is unstyled over HTTPS: ${JSON.stringify(primaryStyle)}`,
    );
    assert(primaryStyle.borderRadius === '10px', `the sign-in button lost its radius over HTTPS: ${JSON.stringify(primaryStyle)}`);
    assert(primaryStyle.height === '36px', `the sign-in button lost its control height over HTTPS: ${JSON.stringify(primaryStyle)}`);
    const cardPaddingTop = await page
      .locator('[data-slot="card"]')
      .first()
      .evaluate((element) => globalThis.getComputedStyle(element).paddingTop);
    assert(cardPaddingTop === '20px', `the card lost its theme padding over HTTPS: ${cardPaddingTop}`);

    await page.getByLabel('Email').fill(adminEmail);
    await page.getByLabel('Password').fill(adminPassword);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('heading', { name: 'Projects', level: 1 }).waitFor({ timeout: 30_000 });
    const projectsButtonStyle = await page
      .getByRole('button', { name: 'New project' })
      .first()
      .evaluate((element) => globalThis.getComputedStyle(element).borderRadius);
    assert(projectsButtonStyle === '10px', `the projects page button is unstyled over HTTPS: radius ${projectsButtonStyle}`);

    assert(cspErrors.length === 0, `browser reported CSP violations over HTTPS:\n${cspErrors.join('\n')}`);
    console.log('Production HTTPS browser check passed: Tailwind styles applied on login and projects, no CSP violations');
  } finally {
    await browser.close();
  }

  console.log('Production HTTPS smoke passed:');
  console.log(`- ${origin}/health/ready -> 200 through the TLS proxy`);
  console.log('- HSTS, nosniff and CSP present; session cookie Secure/HttpOnly/SameSite=Strict');
  console.log('- plain HTTP 8080 is not published to the host');
} finally {
  if (started) {
    console.log('Stopping the production smoke stack...');
    await run([...compose, 'down', '-v']).catch(() => undefined);
  }
  await rm(temporary, { recursive: true, force: true });
}
