import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { hashPassword } from '../../apps/api/src/auth/password';
import { hashSessionToken } from '../../apps/api/src/auth/session';
import { createApp } from '../../apps/api/src/app';
import { adminEmail, createProjectAndStory, startTestStack, type TestStack } from '../helpers/stack';

let stack: TestStack;
beforeAll(async () => {
  stack = await startTestStack();
}, 60_000);
afterAll(async () => {
  await stack?.close();
});

async function createRun(cookie: string, storyId: string, key: string): Promise<string> {
  const response = await stack.app.inject({
    method: 'POST',
    url: `/api/stories/${storyId}/runs`,
    cookies: { orbit_session: cookie },
    headers: { 'idempotency-key': key },
  });
  expect(response.statusCode).toBe(201);
  return response.json().run.id as string;
}

describe('OWASP-focused authentication and authorization security', () => {
  it('rejects unauthenticated access to every protected surface', async () => {
    const projectId = randomUUID();
    const storyId = randomUUID();
    const runId = randomUUID();
    const commitSha = 'c'.repeat(40);
    const requests: { method: 'GET' | 'POST'; url: string; payload?: object }[] = [
      { method: 'GET', url: '/api/auth/me' },
      { method: 'GET', url: '/api/projects' },
      { method: 'GET', url: `/api/projects/${projectId}` },
      { method: 'GET', url: `/api/projects/${projectId}/config` },
      { method: 'POST', url: '/api/projects', payload: { name: 'No session' } },
      { method: 'GET', url: `/api/projects/${projectId}/stories` },
      { method: 'GET', url: `/api/projects/${projectId}/stories/${storyId}` },
      {
        method: 'POST',
        url: `/api/projects/${projectId}/stories`,
        payload: { title: 'No session', description: 'No session.', acceptanceCriteria: 'No session.' },
      },
      { method: 'GET', url: `/api/projects/${projectId}/runs` },
      { method: 'POST', url: `/api/stories/${storyId}/runs` },
      { method: 'GET', url: `/api/runs/${runId}` },
      { method: 'GET', url: `/api/runs/${runId}/events` },
      { method: 'GET', url: `/api/runs/${runId}/transitions` },
      { method: 'GET', url: `/api/runs/${runId}/evidence` },
      { method: 'POST', url: `/api/runs/${runId}/approval`, payload: { commitSha } },
      { method: 'POST', url: `/api/runs/${runId}/merge`, payload: { commitSha } },
    ];
    for (const { method, url, payload } of requests) {
      const response = await stack.app.inject({
        method,
        url,
        headers: { 'idempotency-key': 'security-unauthenticated-001' },
        ...(payload ? { payload } : {}),
      });
      expect(response.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it('hardens login and session handling without persisting raw secrets', async () => {
    const failed = await stack.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@example.com', password: 'not-the-password' },
    });
    expect(failed.statusCode).toBe(401);
    expect(failed.headers['set-cookie']).toBeUndefined();
    expect(failed.json().error).toEqual({ code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' });

    const login = await stack.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@example.com', password: 'integration-test-password' },
    });
    expect(login.statusCode).toBe(200);
    const token = login.cookies[0]!.value;
    const setCookie = String(login.headers['set-cookie']);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    expect(setCookie).toContain('Path=/');
    expect(setCookie).not.toContain('Secure');

    const credentials = await stack.app.store.pool.query('SELECT password_hash FROM users WHERE email = $1', ['admin@example.com']);
    expect(credentials.rows[0]!.password_hash).toMatch(/^scrypt\$/);
    expect(credentials.rows[0]!.password_hash).not.toContain('integration-test-password');
    const session = await stack.app.store.pool.query('SELECT token_hash FROM sessions');
    expect(session.rows[0]!.token_hash).toBe(hashSessionToken(token));
    expect(session.rows[0]!.token_hash).not.toBe(token);

    const tampered = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
    expect((await stack.app.inject({ method: 'GET', url: '/api/auth/me', cookies: { orbit_session: tampered } })).statusCode).toBe(401);
    await stack.app.store.pool.query("UPDATE sessions SET expires_at = now() - interval '1 second'");
    expect((await stack.app.inject({ method: 'GET', url: '/api/auth/me', cookies: { orbit_session: token } })).statusCode).toBe(401);

    const fresh = await stack.login();
    expect((await stack.app.inject({ method: 'POST', url: '/api/auth/logout', cookies: { orbit_session: fresh } })).statusCode).toBe(204);
    expect((await stack.app.inject({ method: 'GET', url: '/api/auth/me', cookies: { orbit_session: fresh } })).statusCode).toBe(401);
  });

  it('does not write passwords, session tokens or cookies to request logs', async () => {
    const logs: string[] = [];
    const loggedApp = await createApp({
      config: stack.config,
      logger: true,
      logStream: {
        write: (message) => {
          logs.push(message);
        },
      },
    });
    try {
      const login = await loggedApp.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: 'admin@example.com', password: 'integration-test-password' },
      });
      expect(login.statusCode).toBe(200);
      const token = login.cookies[0]!.value;
      await loggedApp.inject({ method: 'GET', url: `/api/projects/${randomUUID()}/stories`, cookies: { orbit_session: token } });
      await loggedApp.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'admin@example.com', password: 'wrong-log-password' } });

      const output = logs.join('\n');
      expect(logs.length).toBeGreaterThan(0);
      expect(output).not.toContain('integration-test-password');
      expect(output).not.toContain('wrong-log-password');
      expect(output).not.toContain(token);
      expect(output).not.toContain(`orbit_session=${token}`);
    } finally {
      await loggedApp.close();
    }
  });

  it('denies IDOR attempts across every project, story, run, event, evidence, approval and merge surface', async () => {
    const ownerCookie = await stack.login();
    const victim = await createProjectAndStory(stack, ownerCookie);
    const victimRun = await createRun(ownerCookie, victim.storyId, 'security-victim-run-001');

    await stack.app.store.ensureUser('attacker@example.com', await hashPassword('attacker-test-password'));
    const attackerCookie = await stack.login('attacker@example.com', 'attacker-test-password');
    const attackerProject = await createProjectAndStory(stack, attackerCookie);
    const attackerRun = await createRun(attackerCookie, attackerProject.storyId, 'security-attacker-run-001');

    expect(
      (await stack.app.inject({ method: 'GET', url: `/api/projects/${attackerProject.projectId}/stories`, cookies: { orbit_session: attackerCookie } }))
        .statusCode,
    ).toBe(200);
    expect((await stack.app.inject({ method: 'GET', url: `/api/runs/${attackerRun}`, cookies: { orbit_session: attackerCookie } })).statusCode).toBe(200);

    const commitSha = 'b'.repeat(40);
    const idorRequests: { method: 'GET' | 'POST'; url: string; payload?: object }[] = [
      { method: 'GET', url: `/api/projects/${victim.projectId}` },
      { method: 'GET', url: `/api/projects/${victim.projectId}/config` },
      { method: 'GET', url: `/api/projects/${victim.projectId}/stories` },
      { method: 'GET', url: `/api/projects/${victim.projectId}/stories/${victim.storyId}` },
      {
        method: 'POST',
        url: `/api/projects/${victim.projectId}/stories`,
        payload: { title: 'Injected', description: 'Must be denied.', acceptanceCriteria: 'Denied.' },
      },
      { method: 'GET', url: `/api/projects/${victim.projectId}/runs` },
      { method: 'POST', url: `/api/stories/${victim.storyId}/runs` },
      { method: 'GET', url: `/api/runs/${victimRun}` },
      { method: 'GET', url: `/api/runs/${victimRun}/events` },
      { method: 'GET', url: `/api/runs/${victimRun}/transitions` },
      { method: 'GET', url: `/api/runs/${victimRun}/evidence` },
      { method: 'POST', url: `/api/runs/${victimRun}/approval`, payload: { commitSha } },
      { method: 'POST', url: `/api/runs/${victimRun}/merge`, payload: { commitSha } },
    ];
    for (const { method, url, payload } of idorRequests) {
      const response = await stack.app.inject({
        method,
        url,
        cookies: { orbit_session: attackerCookie },
        headers: { 'idempotency-key': 'security-idor-run-001' },
        ...(payload ? { payload } : {}),
      });
      expect(response.statusCode, `${method} ${url}`).toBe(404);
      expect(response.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Resource not found.' } });
    }

    const missing = randomUUID();
    const missingResponse = await stack.app.inject({ method: 'GET', url: `/api/runs/${missing}`, cookies: { orbit_session: attackerCookie } });
    expect(missingResponse.statusCode).toBe(404);
    expect(missingResponse.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Resource not found.' } });

    // A project path must not resolve a story id from another project the attacker can access.
    const swapped = await stack.app.inject({
      method: 'GET',
      url: `/api/projects/${attackerProject.projectId}/stories/${victim.storyId}`,
      cookies: { orbit_session: attackerCookie },
    });
    expect(swapped.statusCode).toBe(404);
    expect(swapped.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Resource not found.' } });

    const victimStories = await stack.app.inject({ method: 'GET', url: `/api/projects/${victim.projectId}/stories`, cookies: { orbit_session: ownerCookie } });
    expect(victimStories.json().stories).toHaveLength(1);
  });

  it('rejects cross-site mutations and rate-limits repeated login attempts', async () => {
    // A direct session avoids consuming the login limiter this test then exercises.
    const cookie = await stack.sessionFor(adminEmail);
    const crossSite = await stack.app.inject({
      method: 'POST',
      url: '/api/projects',
      cookies: { orbit_session: cookie },
      headers: { origin: 'http://evil.example', 'sec-fetch-site': 'cross-site' },
      payload: { name: 'Cross-site project' },
    });
    expect(crossSite.statusCode).toBe(403);
    expect(crossSite.json().error.code).toBe('CROSS_SITE_REQUEST');

    // The limiter is shared per client address for this app instance, so assert
    // that repeated bad logins are eventually throttled instead of a fixed count.
    let throttled = 0;
    for (let attempt = 0; attempt < 10 && throttled === 0; attempt += 1) {
      const response = await stack.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: adminEmail, password: 'wrong-password-for-rate-limit' },
      });
      if (response.statusCode === 429) throttled = attempt + 1;
      else expect(response.statusCode).toBe(401);
    }
    expect(throttled).toBeGreaterThan(0);
  });
});
