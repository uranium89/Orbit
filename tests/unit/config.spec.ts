import { describe, expect, it } from 'vitest';

import { loadConfig } from '../../apps/api/src/config';
import { loadWorkerConfig } from '../../apps/worker/src/config';

const apiEnvironment = {
  DATABASE_URL: 'postgresql://orbit:placeholder@postgres:5432/orbit',
  ORBIT_ADMIN_EMAIL: 'admin@example.com',
  ORBIT_ADMIN_PASSWORD: 'placeholder-password',
  ORBIT_SESSION_SECRET: 'placeholder-session-secret-32-characters',
};

const workerEnvironment = {
  DATABASE_URL: apiEnvironment.DATABASE_URL,
};

describe('fail-closed environment configuration', () => {
  it('names missing API environment variables without echoing credentials', () => {
    expect(() => loadConfig({ ...apiEnvironment, DATABASE_URL: undefined })).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ ...apiEnvironment, ORBIT_ADMIN_PASSWORD: 'short' })).toThrow(/ORBIT_ADMIN_PASSWORD/);
    expect(() => loadConfig({ ...apiEnvironment, ORBIT_SESSION_SECRET: 'short' })).toThrow(/ORBIT_SESSION_SECRET/);
  });

  it('rejects malformed URLs, ports, and agent modes', () => {
    expect(() => loadConfig({ ...apiEnvironment, DATABASE_URL: 'http://postgres/orbit' })).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ ...apiEnvironment, PORT: 'not-a-port' })).toThrow(/PORT/);
    expect(() => loadConfig({ ...apiEnvironment, ORBIT_AGENT_MODE: 'unknown' })).toThrow(/ORBIT_AGENT_MODE/);
    expect(() => loadWorkerConfig({ ...workerEnvironment, ORBIT_WORKER_HEALTH_PORT: '0' })).toThrow(/ORBIT_WORKER_HEALTH_PORT/);
  });

  it('applies documented local defaults', () => {
    expect(loadConfig(apiEnvironment)).toMatchObject({ port: 3000, agentMode: 'fake', cookieSecure: false });
    expect(loadWorkerConfig(workerEnvironment)).toMatchObject({ healthPort: 3001, agentMode: 'fake' });
  });
});
