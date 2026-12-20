import { createServer } from 'node:http';
import { hostname } from 'node:os';
import { OrbitStore } from '@orbit/database';

import { createAgentAdapter } from './agent.ts';
import { loadWorkerConfig } from './config.ts';
import { runWorkerOnce } from './worker.ts';

const config = loadWorkerConfig();
const store = new OrbitStore(config.databaseUrl);
const workerId = `${hostname()}-${process.pid}`;
await store.migrate();
const adapter = createAgentAdapter(config.agentMode, {
  executable: config.faExecutable,
  outputMode: config.agentOutputMode,
  ...(config.faProvider ? { provider: config.faProvider } : {}),
  ...(config.faModel ? { model: config.faModel } : {}),
  credentialEnv: config.faCredentialEnv,
  allowAmbientAuth: config.faAllowAmbientAuth,
});
adapter.preflight?.();
const healthServer = createServer(async (request, response) => {
  const path = new URL(request.url ?? '/', 'http://localhost').pathname;
  if (request.method !== 'GET' || !['/health/live', '/health/ready'].includes(path)) {
    response.writeHead(404).end();
    return;
  }
  if (path === '/health/live') {
    response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ status: 'ok', service: 'orbit-worker' }));
    return;
  }
  try {
    await store.ping();
    response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ status: 'ready', service: 'orbit-worker', database: 'connected' }));
  } catch {
    response.writeHead(503, { 'content-type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ status: 'unavailable', service: 'orbit-worker', database: 'disconnected' }));
  }
});
await new Promise<void>((resolve, reject) => {
  healthServer.once('error', reject);
  healthServer.listen(config.healthPort, config.healthHost, () => {
    healthServer.off('error', reject);
    resolve();
  });
});

let running = true;
const REAP_INTERVAL_MS = 5_000;
let lastReapAt = 0;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    running = false;
    healthServer.close();
  });
}

while (running) {
  try {
    if (Date.now() - lastReapAt >= REAP_INTERVAL_MS) {
      lastReapAt = Date.now();
      const reaped = await store.reapExpiredRuns();
      for (const transition of reaped) console.log(JSON.stringify({ level: 'warn', message: 'Reaped expired run lease', ...transition }));
    }
    const claimed = await runWorkerOnce(store, adapter, workerId, config.runTimeoutMs, config.leaseSeconds, {
      maxRecords: config.agentMaxRecords,
      maxRecordBytes: config.agentMaxRecordBytes,
      maxLineBytes: config.agentMaxLineBytes,
      maxFileBytes: config.agentMaxFileBytes,
      maxOpenFiles: config.agentMaxOpenFiles,
      minFreeBytes: config.agentMinFreeBytes,
    });
    if (!claimed) await new Promise((resolve) => setTimeout(resolve, config.pollIntervalMs));
  } catch (error) {
    console.error(JSON.stringify({ level: 'error', message: error instanceof Error ? error.message : 'Worker iteration failed' }));
    await new Promise((resolve) => setTimeout(resolve, config.pollIntervalMs));
  }
}

await store.close();
