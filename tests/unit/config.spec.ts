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
    expect(loadConfig(apiEnvironment)).toMatchObject({
      port: 3000,
      agentMode: 'fake',
      deploymentProfile: 'development',
      cookieSecure: false,
      trustProxy: false,
    });
    expect(loadWorkerConfig(workerEnvironment)).toMatchObject({ healthPort: 3001, agentMode: 'fake', agentOutputMode: 'json', faCredentialEnv: [] });
  });

  it('fails closed when the production profile is not HTTPS, proxied and cookie-secure', () => {
    expect(() => loadConfig({ ...apiEnvironment, ORBIT_DEPLOYMENT_PROFILE: 'production' })).toThrow(/COOKIE_SECURE/);
    expect(() => loadConfig({ ...apiEnvironment, ORBIT_DEPLOYMENT_PROFILE: 'production' })).toThrow(/ORBIT_TRUST_PROXY/);
    expect(() => loadConfig({ ...apiEnvironment, ORBIT_DEPLOYMENT_PROFILE: 'production' })).toThrow(/ORBIT_PUBLIC_ORIGIN/);
    expect(() =>
      loadConfig({
        ...apiEnvironment,
        ORBIT_DEPLOYMENT_PROFILE: 'production',
        COOKIE_SECURE: 'true',
        ORBIT_TRUST_PROXY: 'true',
        ORBIT_PUBLIC_ORIGIN: 'http://orbit.example.com',
      }),
    ).toThrow(/https/);

    expect(
      loadConfig({
        ...apiEnvironment,
        ORBIT_DEPLOYMENT_PROFILE: 'production',
        COOKIE_SECURE: 'true',
        ORBIT_TRUST_PROXY: 'true',
        ORBIT_PUBLIC_ORIGIN: 'https://orbit.example.com',
      }),
    ).toMatchObject({ deploymentProfile: 'production', cookieSecure: true, trustProxy: true, publicOrigin: 'https://orbit.example.com' });
  });

  it('rejects ambiguous booleans and out-of-range workload limits instead of guessing', () => {
    expect(() => loadConfig({ ...apiEnvironment, COOKIE_SECURE: 'yes' })).toThrow(/COOKIE_SECURE/);
    expect(() => loadConfig({ ...apiEnvironment, ORBIT_TRUST_PROXY: '1' })).toThrow(/ORBIT_TRUST_PROXY/);
    expect(() => loadConfig({ ...apiEnvironment, ORBIT_LOGIN_ACCOUNT_MAX_FAILURES: '0' })).toThrow(/ORBIT_LOGIN_ACCOUNT_MAX_FAILURES/);
    expect(() => loadConfig({ ...apiEnvironment, ORBIT_AUTHENTICATED_RATE_LIMIT_MAX: '0' })).toThrow(/ORBIT_AUTHENTICATED_RATE_LIMIT_MAX/);
    expect(() => loadConfig({ ...apiEnvironment, ORBIT_DISPATCH_RATE_LIMIT_MAX: '0' })).toThrow(/ORBIT_DISPATCH_RATE_LIMIT_MAX/);
  });

  it('requires a model and an explicit credential source for real fa runs', () => {
    const faEnvironment = {
      ...workerEnvironment,
      ORBIT_AGENT_MODE: 'fa',
      ORBIT_FA_PROVIDER: 'fpt',
      ORBIT_FA_MODEL: 'fpt/model-id',
      ORBIT_FA_CREDENTIAL_ENV: 'FPT_API_KEY',
      FPT_API_KEY: 'placeholder-credential',
    };
    expect(loadWorkerConfig(faEnvironment)).toMatchObject({
      agentMode: 'fa',
      agentOutputMode: 'json',
      faProvider: 'fpt',
      faModel: 'fpt/model-id',
      faCredentialEnv: ['FPT_API_KEY'],
    });
    expect(() => loadWorkerConfig({ ...faEnvironment, ORBIT_FA_MODEL: undefined })).toThrow(/ORBIT_FA_MODEL/);
    expect(() => loadWorkerConfig({ ...faEnvironment, FPT_API_KEY: undefined })).toThrow(/FPT_API_KEY/);
    expect(() => loadWorkerConfig({ ...faEnvironment, ORBIT_FA_CREDENTIAL_ENV: undefined })).toThrow(/ORBIT_FA_CREDENTIAL_ENV/);
    expect(() => loadWorkerConfig({ ...faEnvironment, ORBIT_FA_CREDENTIAL_ENV: 'DATABASE_URL' })).toThrow(/reserved/);
    expect(() => loadWorkerConfig({ ...faEnvironment, ORBIT_FA_OUTPUT_MODE: 'text' })).toThrow(/ORBIT_FA_OUTPUT_MODE/);
    expect(() => loadWorkerConfig({ ...faEnvironment, ORBIT_AGENT_MAX_RECORDS: '0' })).toThrow(/ORBIT_AGENT_MAX_RECORDS/);
    expect(loadWorkerConfig({ ...faEnvironment, ORBIT_FA_CREDENTIAL_ENV: undefined, ORBIT_FA_ALLOW_AMBIENT_AUTH: 'true' })).toMatchObject({
      faAllowAmbientAuth: true,
      faCredentialEnv: [],
    });
  });
});
