import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { hashPassword } from '../../apps/api/src/auth/password';
import { createProjectAndStory, startTestStack, type TestStack } from '../helpers/stack';

let stack: TestStack;
beforeAll(async () => { stack = await startTestStack(); }, 60_000);
afterAll(async () => { await stack?.close(); });

describe('API and PostgreSQL component boundary', () => {
  it('records versioned migrations and applies them idempotently', async () => {
    await stack.app.store.migrate();
    const migrations = await stack.app.store.pool.query('SELECT name FROM schema_migrations ORDER BY name');
    expect(migrations.rows.map((row) => row.name)).toEqual(['001_initial.sql']);
  });

  it('checks readiness and rejects unauthenticated project reads', async () => {
    const ready = await stack.app.inject({ method: 'GET', url: '/health/ready' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({ status: 'ready', database: 'connected' });
    expect((await stack.app.inject({ method: 'GET', url: '/api/projects' })).statusCode).toBe(401);
  });

  it('creates an expiring HttpOnly session and rejects invalid credentials', async () => {
    expect((await stack.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'admin@example.com', password: 'wrong-password' } })).statusCode).toBe(401);
    const response = await stack.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'admin@example.com', password: 'integration-test-password' } });
    expect(response.statusCode).toBe(200);
    expect(response.cookies[0]).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/' });
    expect(response.cookies[0]!.secure).toBeUndefined();
    const me = await stack.app.inject({ method: 'GET', url: '/api/auth/me', cookies: { orbit_session: response.cookies[0]!.value } });
    expect(me.json().user.email).toBe('admin@example.com');
  });

  it('persists projects/stories and makes dispatch idempotent', async () => {
    const cookie = await stack.login();
    const { projectId, storyId } = await createProjectAndStory(stack, cookie);
    const stories = await stack.app.inject({ method: 'GET', url: `/api/projects/${projectId}/stories`, cookies: { orbit_session: cookie } });
    expect(stories.json().stories).toHaveLength(1);
    expect(stories.json().stories[0].refinedStory).toContain('Acceptance criteria');

    const headers = { 'idempotency-key': 'component-dispatch-001' };
    const first = await stack.app.inject({ method: 'POST', url: `/api/stories/${storyId}/runs`, cookies: { orbit_session: cookie }, headers });
    const replay = await stack.app.inject({ method: 'POST', url: `/api/stories/${storyId}/runs`, cookies: { orbit_session: cookie }, headers });
    expect(first.statusCode).toBe(201);
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toMatchObject({ idempotentReplay: true, run: { id: first.json().run.id, status: 'QUEUED' } });
    const events = await stack.app.inject({ method: 'GET', url: `/api/runs/${first.json().run.id}/events`, cookies: { orbit_session: cookie } });
    expect(events.json().events).toHaveLength(1);
  });

  it('denies cross-project access and invalidates logged-out sessions', async () => {
    const ownerCookie = await stack.login();
    const { projectId } = await createProjectAndStory(stack, ownerCookie);
    await stack.app.store.ensureUser('other@example.com', await hashPassword('other-test-password'));
    const otherCookie = await stack.login('other@example.com', 'other-test-password');
    const response = await stack.app.inject({ method: 'GET', url: `/api/projects/${projectId}/stories`, cookies: { orbit_session: otherCookie } });
    expect(response.statusCode).toBe(404);
    expect((await stack.app.inject({ method: 'POST', url: '/api/auth/logout', cookies: { orbit_session: otherCookie } })).statusCode).toBe(204);
    expect((await stack.app.inject({ method: 'GET', url: '/api/auth/me', cookies: { orbit_session: otherCookie } })).statusCode).toBe(401);
  });
});
