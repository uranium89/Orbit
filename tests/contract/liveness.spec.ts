import { afterAll, describe, expect, it } from 'vitest';

import { createApp } from '../../apps/api/src/app';

const app = await createApp({
  logger: false,
  config: {
    databaseUrl: 'postgresql://orbit:orbit@127.0.0.1:5432/orbit_contract',
    adminEmail: 'admin@example.com',
    adminPassword: 'contract-test-password',
    sessionSecret: 'contract-test-session-secret-32-bytes',
    repositoryRoot: '/tmp/orbit-contract-repositories',
    agentMode: 'fake',
    host: '127.0.0.1',
    port: 3000,
    cookieSecure: false,
  },
});

afterAll(async () => {
  await app.close();
});

describe('public API liveness contract', () => {
  it('exposes liveness without credentials or a database connection', async () => {
    const response = await app.inject({ method: 'GET', url: '/health/live' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok', service: 'orbit-api' });
  });
});
