import { createApp } from './app.ts';
import { hashPassword } from './auth/password.ts';
import { loadConfig } from './config.ts';

const config = loadConfig();
const app = await createApp({ config, logger: true });

await app.store.migrate();
await app.store.ensureUser(config.adminEmail, await hashPassword(config.adminPassword));
await app.store.deleteExpiredSessions();
await app.listen({ host: config.host, port: config.port });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await app.close();
    process.exit(0);
  });
}
