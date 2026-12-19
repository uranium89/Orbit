import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../../apps/api/src/app';
import { hashPassword } from '../../apps/api/src/auth/password';
import { hashSessionToken } from '../../apps/api/src/auth/session';
import { createProjectAndStory, startTestStack, type TestStack } from '../helpers/stack';

let stack: TestStack;
beforeAll(async () => {
  stack = await startTestStack();
}, 60_000);
afterAll(async () => {
  await stack?.close();
});

async function createRun(cookie: string, storyId: string, idempotencyKey: string): Promise<string> {
  const response = await stack.app.inject({
    method: 'POST',
    url: `/api/stories/${storyId}/runs`,
    cookies: { orbit_session: cookie },
    headers: { 'idempotency-key': idempotencyKey },
  });
  expect(response.statusCode).toBe(201);
  return response.json().run.id as string;
}

describe('local authentication and project-scoped authorization workflow', () => {
  it('logs in with a persistent hashed session, rejects bad credentials, and logs out', async () => {
    expect((await stack.app.inject({ method: 'GET', url: '/api/auth/me' })).statusCode).toBe(401);
    expect((await stack.app.inject({ method: 'GET', url: '/api/projects' })).statusCode).toBe(401);

    const invalid = await stack.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@example.com', password: 'wrong-password' },
    });
    expect(invalid.statusCode).toBe(401);
    expect(invalid.json().error.code).toBe('INVALID_CREDENTIALS');
    expect(invalid.body).not.toContain('admin@example.com');
    expect(invalid.body).not.toContain('wrong-password');

    const login = await stack.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@example.com', password: 'integration-test-password' },
    });
    expect(login.statusCode).toBe(200);
    expect(login.body).not.toContain('integration-test-password');
    const cookie = login.cookies[0]!;
    const setCookie = String(login.headers['set-cookie']);
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/' });
    expect(cookie.secure).toBeUndefined();
    expect(setCookie).toContain('Max-Age=43200');
    expect(setCookie).not.toContain('Secure');

    const sessions = await stack.app.store.pool.query('SELECT token_hash FROM sessions');
    expect(sessions.rows[0]!.token_hash).toBe(hashSessionToken(cookie.value));
    expect(sessions.rows[0]!.token_hash).not.toBe(cookie.value);

    const secondApp = await createApp({ config: stack.config, logger: false });
    try {
      const meOnSecondInstance = await secondApp.inject({
        method: 'GET',
        url: '/api/auth/me',
        cookies: { orbit_session: cookie.value },
      });
      expect(meOnSecondInstance.statusCode).toBe(200);
      expect(meOnSecondInstance.json().user.email).toBe('admin@example.com');
    } finally {
      await secondApp.close();
    }

    expect(
      (
        await stack.app.inject({
          method: 'POST',
          url: '/api/auth/logout',
          cookies: { orbit_session: cookie.value },
        })
      ).statusCode,
    ).toBe(204);
    expect(
      (
        await stack.app.inject({
          method: 'GET',
          url: '/api/auth/me',
          cookies: { orbit_session: cookie.value },
        })
      ).statusCode,
    ).toBe(401);
    expect((await stack.app.store.pool.query('SELECT count(*)::int AS count FROM sessions')).rows[0]!.count).toBe(0);
  });

  it('shares only explicitly joined projects and denies identifier swaps', async () => {
    const ownerCookie = await stack.login();
    const shared = await createProjectAndStory(stack, ownerCookie);
    const privateProject = await createProjectAndStory(stack, ownerCookie);
    const sharedRun = await createRun(ownerCookie, shared.storyId, 'functional-shared-run-001');
    const privateRun = await createRun(ownerCookie, privateProject.storyId, 'functional-private-run-001');

    const member = await stack.app.store.ensureUser('functional-member@example.com', await hashPassword('member-test-password'));
    await stack.app.store.addProjectMember(shared.projectId, member.id);
    const memberCookie = await stack.login('functional-member@example.com', 'member-test-password');

    const projects = await stack.app.inject({ method: 'GET', url: '/api/projects', cookies: { orbit_session: memberCookie } });
    expect(projects.json().projects.map((project: { id: string }) => project.id)).toContain(shared.projectId);
    expect(projects.json().projects.map((project: { id: string }) => project.id)).not.toContain(privateProject.projectId);

    expect(
      (await stack.app.inject({ method: 'GET', url: `/api/projects/${shared.projectId}/stories`, cookies: { orbit_session: memberCookie } })).statusCode,
    ).toBe(200);
    expect((await stack.app.inject({ method: 'GET', url: `/api/runs/${sharedRun}`, cookies: { orbit_session: memberCookie } })).statusCode).toBe(200);
    expect(
      (await stack.app.inject({ method: 'GET', url: `/api/projects/${privateProject.projectId}/stories`, cookies: { orbit_session: memberCookie } }))
        .statusCode,
    ).toBe(404);
    expect((await stack.app.inject({ method: 'GET', url: `/api/runs/${privateRun}`, cookies: { orbit_session: memberCookie } })).statusCode).toBe(404);
    expect(
      (
        await stack.app.inject({
          method: 'POST',
          url: `/api/projects/${privateProject.projectId}/stories`,
          cookies: { orbit_session: memberCookie },
          payload: { title: 'Denied story', description: 'This must not be created.', acceptanceCriteria: 'Denied.' },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await stack.app.inject({
          method: 'POST',
          url: `/api/stories/${privateProject.storyId}/runs`,
          cookies: { orbit_session: memberCookie },
          headers: { 'idempotency-key': 'functional-denied-run-001' },
        })
      ).statusCode,
    ).toBe(404);

    await stack.app.store.ensureUser('functional-outsider@example.com', await hashPassword('outsider-test-password'));
    const outsiderCookie = await stack.login('functional-outsider@example.com', 'outsider-test-password');
    expect((await stack.app.inject({ method: 'GET', url: `/api/runs/${sharedRun}/events`, cookies: { orbit_session: outsiderCookie } })).statusCode).toBe(404);
    expect((await stack.app.inject({ method: 'GET', url: `/api/runs/${sharedRun}/evidence`, cookies: { orbit_session: outsiderCookie } })).statusCode).toBe(
      404,
    );
  });
});
