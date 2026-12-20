import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';

import { createApp } from '../../apps/api/src/app';
import { adminEmail, adminPassword, createProjectAndStory, startTestStack, type TestStack } from '../helpers/stack';

let stack: TestStack;
beforeAll(async () => {
  stack = await startTestStack();
}, 60_000);
afterAll(async () => {
  await stack?.close();
});

function productionConfig() {
  return {
    ...stack.config,
    deploymentProfile: 'production' as const,
    cookieSecure: true,
    trustProxy: true,
    publicOrigin: 'https://orbit.example.com',
    loginAccountMaxFailures: 1_000,
    loginAddressMaxFailures: 10_000,
    authenticatedRateLimitMax: 1_000,
    dispatchRateLimitMax: 100,
  };
}

async function withApp<T>(config: Parameters<typeof createApp>[0]['config'], run: (app: FastifyInstance) => Promise<T>): Promise<T> {
  const app = await createApp({ config, logger: false });
  try {
    return await run(app);
  } finally {
    await app.close();
  }
}

async function badLogin(app: FastifyInstance, email: string, remoteAddress: string, forwardedFor?: string) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { email, password: 'wrong-password' },
    remoteAddress,
    ...(forwardedFor ? { headers: { 'x-forwarded-for': forwardedFor } } : {}),
  });
}

describe('HTTPS ingress, proxy and workload boundaries', () => {
  it('only trusts forwarded client addresses when the production proxy profile enables it', async () => {
    await withApp(stack.config, async (app) => {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        expect((await badLogin(app, `untrusted-${attempt}@example.com`, '127.0.0.1', '198.51.100.1')).statusCode).toBe(401);
      }
      // The forwarding header is ignored, so the sixth request shares the same
      // address bucket as the previous five and is throttled.
      expect((await badLogin(app, 'untrusted-6@example.com', '127.0.0.1', '198.51.100.2')).statusCode).toBe(429);
    });

    await withApp(productionConfig(), async (app) => {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        expect((await badLogin(app, `trusted-${attempt}@example.com`, '127.0.0.1', '198.51.100.1')).statusCode).toBe(401);
      }
      // One trusted hop means the proxy-provided address is the client key, so
      // a different client address gets a fresh bucket.
      expect((await badLogin(app, 'trusted-6@example.com', '127.0.0.1', '198.51.100.2')).statusCode).toBe(401);
    });
  });

  it('sets Secure cookies and HTTPS security headers only in the production profile', async () => {
    await withApp(productionConfig(), async (app) => {
      const login = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: adminEmail, password: adminPassword },
      });
      expect(login.statusCode).toBe(200);
      expect(login.cookies[0]!.secure).toBe(true);
      expect(String(login.headers['set-cookie'])).toContain('Secure');
      expect(login.headers['strict-transport-security']).toContain('max-age=31536000');
      expect(login.headers['content-security-policy']).toContain("default-src 'none'");
      expect(login.headers['x-content-type-options']).toBe('nosniff');
      expect(login.headers['x-frame-options']).toBe('DENY');
      expect(login.headers['referrer-policy']).toBe('no-referrer');

      const live = await app.inject({ method: 'GET', url: '/health/live' });
      expect(live.headers['strict-transport-security']).toContain('max-age=31536000');
    });

    const development = await stack.app.inject({ method: 'GET', url: '/health/live' });
    expect(development.headers['strict-transport-security']).toBeUndefined();
    expect(development.headers['x-content-type-options']).toBe('nosniff');
  });

  it('binds mutation origins to the configured public origin in production', async () => {
    const cookie = await stack.sessionFor(adminEmail);
    await withApp(productionConfig(), async (app) => {
      const deniedOrigin = await app.inject({
        method: 'POST',
        url: '/api/projects',
        cookies: { orbit_session: cookie },
        headers: { origin: 'https://evil.example' },
        payload: { name: 'Cross-origin project' },
      });
      expect(deniedOrigin.statusCode).toBe(403);
      expect(deniedOrigin.json().error.code).toBe('CROSS_SITE_REQUEST');

      // Matching the internal Host header is not enough: production trusts the
      // public origin, not whatever host the request claims.
      const deniedHost = await app.inject({
        method: 'POST',
        url: '/api/projects',
        cookies: { orbit_session: cookie },
        headers: { origin: 'https://localhost:80', host: 'localhost:80' },
        payload: { name: 'Host-mismatch project' },
      });
      expect(deniedHost.statusCode).toBe(403);

      const allowed = await app.inject({
        method: 'POST',
        url: '/api/projects',
        cookies: { orbit_session: cookie },
        headers: { origin: 'https://orbit.example.com' },
        payload: { name: 'Public-origin project' },
      });
      expect(allowed.statusCode).toBe(201);
    });
  });

  it('locks an account after repeated failures even when the client address rotates', async () => {
    await withApp({ ...stack.config, loginAccountMaxFailures: 2, loginAddressMaxFailures: 100 }, async (app) => {
      expect((await badLogin(app, 'victim@example.com', '192.0.2.10')).statusCode).toBe(401);
      expect((await badLogin(app, 'victim@example.com', '192.0.2.11')).statusCode).toBe(401);
      const locked = await badLogin(app, 'victim@example.com', '192.0.2.12');
      expect(locked.statusCode).toBe(429);
      expect(locked.json().error.code).toBe('TOO_MANY_ATTEMPTS');
      expect(locked.headers['retry-after']).toBeDefined();
    });
  });

  it('bounds authenticated mutations and agent dispatches per user, but not read-only load', async () => {
    const cookie = await stack.sessionFor(adminEmail);
    await withApp({ ...stack.config, authenticatedRateLimitMax: 2 }, async (app) => {
      let created = 0;
      const createProject = () =>
        app.inject({ method: 'POST', url: '/api/projects', cookies: { orbit_session: cookie }, payload: { name: `Mutation ceiling ${(created += 1)}` } });
      expect((await createProject()).statusCode).toBe(201);
      expect((await createProject()).statusCode).toBe(201);
      expect((await createProject()).statusCode).toBe(429);

      // Read-only requests are a different cost class: the documented 30-user
      // read-only scenario depends on GETs not consuming the mutation quota.
      for (let attempt = 0; attempt < 10; attempt += 1) {
        expect((await app.inject({ method: 'GET', url: '/api/projects', cookies: { orbit_session: cookie } })).statusCode).toBe(200);
      }
    });

    const { storyId } = await createProjectAndStory(stack, cookie);
    await withApp({ ...stack.config, dispatchRateLimitMax: 1 }, async (app) => {
      const dispatch = (key: string) =>
        app.inject({
          method: 'POST',
          url: `/api/stories/${storyId}/runs`,
          cookies: { orbit_session: cookie },
          headers: { 'idempotency-key': key },
        });
      expect((await dispatch('workload-dispatch-001')).statusCode).toBe(201);
      expect((await dispatch('workload-dispatch-002')).statusCode).toBe(429);
    });
  });
});
