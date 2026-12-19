import { hostname } from 'node:os';
import { OrbitStore } from '@orbit/database';

import { createAgentAdapter } from './agent.ts';
import { loadWorkerConfig } from './config.ts';
import { runWorkerOnce } from './worker.ts';

const config = loadWorkerConfig();
const store = new OrbitStore(config.databaseUrl);
const workerId = `${hostname()}-${process.pid}`;
await store.migrate();
let running = true;
const adapter = createAgentAdapter(config.agentMode);

while (running) {
  try {
    const claimed = await runWorkerOnce(store, adapter, workerId, config.runTimeoutMs);
    if (!claimed) await new Promise((resolve) => setTimeout(resolve, config.pollIntervalMs));
  } catch (error) {
    console.error(JSON.stringify({ level: 'error', message: error instanceof Error ? error.message : 'Worker iteration failed' }));
    await new Promise((resolve) => setTimeout(resolve, config.pollIntervalMs));
  }
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    running = false;
    await store.close();
    process.exit(0);
  });
}
