import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';

/**
 * The local UI origin for the desktop window.
 *
 * The renderer must not have Node access, and the existing web app talks to
 * the API with same-origin relative URLs (`/api/...`). This server therefore
 * serves the built web assets and reverse-proxies `/api` and `/health` to the
 * loopback API. It binds loopback only and never exposes the filesystem.
 */

export interface UiServerOptions {
  webRoot: string;
  apiOrigin: string;
  host?: string;
  port?: number;
}

export interface UiServer {
  url: string;
  port: number;
  close(): Promise<void>;
}

const CONTENT_TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']);

function isProxyPath(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/') || pathname === '/health' || pathname.startsWith('/health/');
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(payload);
}

function proxy(request: IncomingMessage, response: ServerResponse, apiOrigin: string): void {
  const target = new URL(request.url ?? '/', apiOrigin);
  const headers: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined || HOP_BY_HOP.has(name)) continue;
    headers[name] = Array.isArray(value) ? value : [value].flat();
  }
  headers.host = target.host;
  const upstream = httpRequest(
    target,
    {
      method: request.method,
      headers,
    },
    (upstreamResponse) => {
      const responseHeaders: Record<string, string | string[]> = {};
      for (const [name, value] of Object.entries(upstreamResponse.headers)) {
        if (value === undefined || HOP_BY_HOP.has(name)) continue;
        responseHeaders[name] = value;
      }
      response.writeHead(upstreamResponse.statusCode ?? 502, responseHeaders);
      upstreamResponse.pipe(response);
    },
  );
  upstream.on('error', () => {
    if (!response.headersSent) {
      sendJson(response, 503, {
        error: { code: 'API_UNAVAILABLE', message: 'The local Orbit API is not reachable yet. Wait for startup to finish and retry.' },
      });
    } else {
      response.destroy();
    }
  });
  request.pipe(upstream);
}

async function serveStatic(root: string, pathname: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    sendJson(response, 400, { error: { code: 'BAD_PATH', message: 'Malformed URL path.' } });
    return;
  }
  if (decoded.includes('\0')) {
    sendJson(response, 400, { error: { code: 'BAD_PATH', message: 'Malformed URL path.' } });
    return;
  }
  const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const candidate = resolve(join(root, relative));
  if (candidate !== resolve(root) && !candidate.startsWith(`${resolve(root)}${sep}`)) {
    sendJson(response, 404, { error: { code: 'NOT_FOUND', message: 'Resource not found.' } });
    return;
  }
  let info;
  try {
    info = await stat(candidate);
  } catch {
    sendJson(response, 404, { error: { code: 'NOT_FOUND', message: 'Resource not found.' } });
    return;
  }
  if (!info.isFile()) {
    sendJson(response, 404, { error: { code: 'NOT_FOUND', message: 'Resource not found.' } });
    return;
  }
  response.writeHead(200, {
    'content-type': CONTENT_TYPES[extname(candidate).toLowerCase()] ?? 'application/octet-stream',
    'content-length': String(info.size),
    'cache-control': relative === 'index.html' ? 'no-store' : 'public, max-age=31536000, immutable',
    'x-content-type-options': 'nosniff',
  });
  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  createReadStream(candidate).pipe(response);
}

export async function startUiServer(options: UiServerOptions): Promise<UiServer> {
  const { webRoot, apiOrigin, host = '127.0.0.1', port = 0 } = options;
  const server = createServer((request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (isProxyPath(pathname)) {
      proxy(request, response, apiOrigin);
      return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      sendJson(response, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Static assets only support GET and HEAD.' } });
      return;
    }
    void serveStatic(webRoot, pathname, request, response);
  });

  await new Promise<void>((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolvePromise();
    });
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('The desktop UI server did not bind a TCP port.');
  return {
    url: `http://${host}:${address.port}`,
    port: address.port,
    close: () =>
      new Promise<void>((resolvePromise, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolvePromise()));
      }),
  };
}
