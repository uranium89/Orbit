import { createServer, type Server } from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { startUiServer, type UiServer } from '../../apps/desktop/src/ui-server';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function webRoot(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-web-'));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, 'index.html'), '<!doctype html><title>Orbit</title>');
  await mkdir(join(directory, 'assets'));
  await writeFile(join(directory, 'assets', 'app.js'), 'console.log("orbit");');
  return directory;
}

async function fakeApi(): Promise<{ origin: string; server: Server }> {
  const server = createServer((request, response) => {
    if (request.url === '/api/auth/me') {
      response.writeHead(200, { 'content-type': 'application/json', 'x-api': 'yes' });
      response.end(JSON.stringify({ user: { id: 'user-1', email: 'admin@orbit.local' } }));
      return;
    }
    if (request.url === '/api/auth/login' && request.method === 'POST') {
      let body = '';
      request.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
      request.on('end', () => {
        response.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'orbit_session=token; HttpOnly; SameSite=Strict' });
        response.end(JSON.stringify({ received: JSON.parse(body) }));
      });
      return;
    }
    response.writeHead(404, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: { code: 'NOT_FOUND' } }));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('expected a TCP address');
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { origin: `http://127.0.0.1:${address.port}`, server };
}

async function uiServer(webRootPath: string, apiOrigin: string): Promise<UiServer> {
  const server = await startUiServer({ webRoot: webRootPath, apiOrigin, host: '127.0.0.1', port: 0 });
  cleanups.push(() => server.close());
  return server;
}

describe('desktop UI server', () => {
  it('serves built web assets with safe content types', async () => {
    const root = await webRoot();
    const { origin } = await fakeApi();
    const server = await uiServer(root, origin);

    const index = await fetch(`${server.url}/`);
    expect(index.status).toBe(200);
    expect(index.headers.get('content-type')).toContain('text/html');
    await expect(index.text()).resolves.toContain('<title>Orbit</title>');

    const asset = await fetch(`${server.url}/assets/app.js`);
    expect(asset.status).toBe(200);
    expect(asset.headers.get('content-type')).toContain('text/javascript');
  });

  it('proxies API and health requests to the local API, including cookies and bodies', async () => {
    const root = await webRoot();
    const { origin } = await fakeApi();
    const server = await uiServer(root, origin);

    const me = await fetch(`${server.url}/api/auth/me`);
    expect(me.status).toBe(200);
    expect(me.headers.get('x-api')).toBe('yes');
    await expect(me.json()).resolves.toEqual({ user: { id: 'user-1', email: 'admin@orbit.local' } });

    const login = await fetch(`${server.url}/api/auth/login`, { method: 'POST', body: JSON.stringify({ email: 'a@b.c' }) });
    expect(login.status).toBe(200);
    expect(login.headers.get('set-cookie')).toContain('orbit_session=token');
    await expect(login.json()).resolves.toEqual({ received: { email: 'a@b.c' } });
  });

  it('does not serve files outside the web root', async () => {
    const root = await webRoot();
    const { origin } = await fakeApi();
    const server = await uiServer(root, origin);
    const traversal = await fetch(`${server.url}/%2e%2e/%2e%2e/package.json`);
    expect(traversal.status).toBe(404);
  });

  it('returns an actionable 503 when the API is unreachable', async () => {
    const root = await webRoot();
    const server = await uiServer(root, 'http://127.0.0.1:1');
    const response = await fetch(`${server.url}/health/ready`);
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'API_UNAVAILABLE' } });
  });

  it('rejects non-read methods for static assets', async () => {
    const root = await webRoot();
    const { origin } = await fakeApi();
    const server = await uiServer(root, origin);
    const response = await fetch(`${server.url}/index.html`, { method: 'POST' });
    expect(response.status).toBe(405);
  });
});
