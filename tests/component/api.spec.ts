import { readdir } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../../apps/api/src/app';
import { hashPassword } from '../../apps/api/src/auth/password';
import { apiErrorSchema, projectResponseSchema, storyResponseSchema } from '../../packages/contracts/src/index';
import { commitRepositoryFile, createProjectAndStory, startTestStack, type TestStack } from '../helpers/stack';

let stack: TestStack;
beforeAll(async () => {
  stack = await startTestStack();
}, 60_000);
afterAll(async () => {
  await stack?.close();
});

describe('API and PostgreSQL component boundary', () => {
  it('records versioned migrations and applies them idempotently', async () => {
    await stack.app.store.migrate();
    const migrations = await stack.app.store.pool.query('SELECT name FROM schema_migrations ORDER BY name');
    expect(migrations.rows.map((row) => row.name)).toEqual(['001_initial.sql', '002_project_members.sql', '003_run_transitions.sql', '004_merge_evidence.sql']);
  });

  it('refuses to run an older application against a newer recorded schema', async () => {
    await stack.app.store.pool.query("INSERT INTO schema_migrations (name) VALUES ('999_future.sql') ON CONFLICT DO NOTHING");
    try {
      await expect(stack.app.store.migrate()).rejects.toThrow(/DATABASE_SCHEMA_INCOMPATIBLE.*999_future/);
    } finally {
      await stack.app.store.pool.query("DELETE FROM schema_migrations WHERE name = '999_future.sql'");
    }
    await expect(stack.app.store.migrate()).resolves.toBeUndefined();
  });

  it('checks readiness and rejects unauthenticated project reads', async () => {
    const ready = await stack.app.inject({ method: 'GET', url: '/health/ready' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({ status: 'ready', database: 'connected' });
    expect((await stack.app.inject({ method: 'GET', url: '/api/projects' })).statusCode).toBe(401);
  });

  it('creates an expiring HttpOnly session and rejects invalid credentials', async () => {
    expect(
      (await stack.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'admin@example.com', password: 'wrong-password' } })).statusCode,
    ).toBe(401);
    const response = await stack.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@example.com', password: 'integration-test-password' },
    });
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

  it('applies the same membership policy to project, story and run operations', async () => {
    const ownerCookie = await stack.sessionFor('admin@example.com');
    const { projectId, storyId } = await createProjectAndStory(stack, ownerCookie);
    const runResponse = await stack.app.inject({
      method: 'POST',
      url: `/api/stories/${storyId}/runs`,
      cookies: { orbit_session: ownerCookie },
      headers: { 'idempotency-key': 'component-membership-001' },
    });
    expect(runResponse.statusCode).toBe(201);
    const runId = runResponse.json().run.id as string;

    const member = await stack.app.store.ensureUser('member@example.com', await hashPassword('member-test-password'));
    await stack.app.store.addProjectMember(projectId, member.id);
    const memberCookie = await stack.sessionFor('member@example.com');

    expect((await stack.app.inject({ method: 'GET', url: '/api/projects', cookies: { orbit_session: memberCookie } })).json().projects).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: projectId })]),
    );
    expect((await stack.app.inject({ method: 'GET', url: `/api/projects/${projectId}/stories`, cookies: { orbit_session: memberCookie } })).statusCode).toBe(
      200,
    );
    expect(
      (
        await stack.app.inject({
          method: 'POST',
          url: `/api/projects/${projectId}/stories`,
          cookies: { orbit_session: memberCookie },
          payload: {
            title: 'Member-created story',
            description: 'A member with project access can mutate project content.',
            acceptanceCriteria: 'The story is persisted.',
          },
        })
      ).statusCode,
    ).toBe(201);
    expect((await stack.app.inject({ method: 'GET', url: `/api/projects/${projectId}/runs`, cookies: { orbit_session: memberCookie } })).statusCode).toBe(200);
    expect((await stack.app.inject({ method: 'GET', url: `/api/runs/${runId}`, cookies: { orbit_session: memberCookie } })).statusCode).toBe(200);
    expect((await stack.app.inject({ method: 'GET', url: `/api/runs/${runId}/events`, cookies: { orbit_session: memberCookie } })).statusCode).toBe(200);
    expect((await stack.app.inject({ method: 'GET', url: `/api/runs/${runId}/evidence`, cookies: { orbit_session: memberCookie } })).statusCode).toBe(200);

    const commitSha = 'a'.repeat(40);
    expect(
      (await stack.app.inject({ method: 'POST', url: `/api/runs/${runId}/approval`, cookies: { orbit_session: memberCookie }, payload: { commitSha } }))
        .statusCode,
    ).toBe(409);
    expect(
      (await stack.app.inject({ method: 'POST', url: `/api/runs/${runId}/merge`, cookies: { orbit_session: memberCookie }, payload: { commitSha } }))
        .statusCode,
    ).toBe(409);

    await stack.app.store.ensureUser('outsider@example.com', await hashPassword('outsider-test-password'));
    const outsiderCookie = await stack.sessionFor('outsider@example.com');
    const outsiderRequests: { method: 'GET' | 'POST'; url: string }[] = [
      { method: 'GET', url: `/api/projects/${projectId}/stories` },
      { method: 'GET', url: `/api/projects/${projectId}/runs` },
      { method: 'POST', url: `/api/stories/${storyId}/runs` },
      { method: 'GET', url: `/api/runs/${runId}` },
      { method: 'GET', url: `/api/runs/${runId}/events` },
      { method: 'GET', url: `/api/runs/${runId}/evidence` },
    ];
    for (const { method, url } of outsiderRequests) {
      const response = await stack.app.inject({
        method,
        url,
        cookies: { orbit_session: outsiderCookie },
        headers: { 'idempotency-key': 'component-outsider-001' },
      });
      expect(response.statusCode, `${method} ${url}`).toBe(404);
    }
    expect(
      (await stack.app.inject({ method: 'POST', url: `/api/runs/${runId}/approval`, cookies: { orbit_session: outsiderCookie }, payload: { commitSha } }))
        .statusCode,
    ).toBe(404);
    expect(
      (await stack.app.inject({ method: 'POST', url: `/api/runs/${runId}/merge`, cookies: { orbit_session: outsiderCookie }, payload: { commitSha } }))
        .statusCode,
    ).toBe(404);
  });

  it('creates and retrieves a project and refined story with durable data', async () => {
    const cookie = await stack.sessionFor('admin@example.com');
    const { projectId, storyId } = await createProjectAndStory(stack, cookie);

    const projectResponse = await stack.app.inject({ method: 'GET', url: `/api/projects/${projectId}`, cookies: { orbit_session: cookie } });
    expect(projectResponse.statusCode).toBe(200);
    expect(projectResponseSchema.parse(projectResponse.json()).project).toMatchObject({ id: projectId, name: 'Integration project', defaultBranch: 'main' });

    const storyResponse = await stack.app.inject({ method: 'GET', url: `/api/projects/${projectId}/stories/${storyId}`, cookies: { orbit_session: cookie } });
    expect(storyResponse.statusCode).toBe(200);
    const story = storyResponseSchema.parse(storyResponse.json()).story;
    expect(story).toMatchObject({ id: storyId, projectId });
    expect(story.refinedStory).toContain('Acceptance criteria');

    // A second API process shares only PostgreSQL and the repository root: the data must still be there.
    const secondApp = await createApp({ config: stack.config, logger: false });
    try {
      const durableProject = await secondApp.inject({ method: 'GET', url: `/api/projects/${projectId}`, cookies: { orbit_session: cookie } });
      expect(durableProject.statusCode).toBe(200);
      expect(projectResponseSchema.parse(durableProject.json()).project.id).toBe(projectId);
      const durableStory = await secondApp.inject({ method: 'GET', url: `/api/projects/${projectId}/stories/${storyId}`, cookies: { orbit_session: cookie } });
      expect(storyResponseSchema.parse(durableStory.json()).story).toEqual(story);
    } finally {
      await secondApp.close();
    }
  });

  it('denies a story id swapped into another project the same user can access', async () => {
    const cookie = await stack.sessionFor('admin@example.com');
    const first = await createProjectAndStory(stack, cookie);
    const second = await createProjectAndStory(stack, cookie);
    expect(
      (await stack.app.inject({ method: 'GET', url: `/api/projects/${second.projectId}/stories/${second.storyId}`, cookies: { orbit_session: cookie } }))
        .statusCode,
    ).toBe(200);
    const swapped = await stack.app.inject({
      method: 'GET',
      url: `/api/projects/${first.projectId}/stories/${second.storyId}`,
      cookies: { orbit_session: cookie },
    });
    expect(swapped.statusCode).toBe(404);
    expect(swapped.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Resource not found.' } });
  });

  it('rejects malformed project and story DTOs without partial writes', async () => {
    const cookie = await stack.sessionFor('admin@example.com');
    const { projectId } = await createProjectAndStory(stack, cookie);
    const countRows = async () =>
      (await stack.app.store.pool.query('SELECT (SELECT count(*)::int FROM projects) AS projects, (SELECT count(*)::int FROM stories) AS stories')).rows[0];
    const before = await countRows();
    const repositoriesBefore = (await readdir(stack.repositoryRoot)).sort();

    const malformedProjects: unknown[] = [{ name: 'x' }, { name: 'Valid name', repositoryPath: '/tmp/escape' }, { name: 42 }, {}];
    for (const payload of malformedProjects) {
      const response = await stack.app.inject({ method: 'POST', url: '/api/projects', cookies: { orbit_session: cookie }, payload: payload as object });
      expect(response.statusCode, JSON.stringify(payload)).toBe(400);
      expect(apiErrorSchema.parse(response.json()).error.code).toBe('VALIDATION_ERROR');
      expect(Array.isArray(apiErrorSchema.parse(response.json()).error.details)).toBe(true);
    }

    const malformedStories: unknown[] = [
      { title: 'ab', description: 'short', acceptanceCriteria: '' },
      { title: 'Valid title', description: 'A valid description.' },
      { title: 'Valid title', description: 'A valid description.', acceptanceCriteria: 'It works.', projectId },
      { title: 7, description: [], acceptanceCriteria: {} },
    ];
    for (const payload of malformedStories) {
      const response = await stack.app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/stories`,
        cookies: { orbit_session: cookie },
        payload: payload as object,
      });
      expect(response.statusCode, JSON.stringify(payload)).toBe(400);
      expect(apiErrorSchema.parse(response.json()).error.code).toBe('VALIDATION_ERROR');
    }

    expect(await countRows()).toEqual(before);
    expect((await readdir(stack.repositoryRoot)).sort()).toEqual(repositoriesBefore);
  });

  it('validates .orbit.yml through the project config endpoint', async () => {
    const cookie = await stack.sessionFor('admin@example.com');
    const { projectId } = await createProjectAndStory(stack, cookie);
    const projectRow = await stack.app.store.pool.query('SELECT repository_path FROM projects WHERE id = $1', [projectId]);
    const repositoryPath = String(projectRow.rows[0]!.repository_path);

    const seeded = await stack.app.inject({ method: 'GET', url: `/api/projects/${projectId}/config`, cookies: { orbit_session: cookie } });
    expect(seeded.statusCode).toBe(200);
    expect(seeded.json().config).toMatchObject({
      version: 1,
      gates: [
        { id: 'tests', timeoutMs: 30_000 },
        { id: 'security', timeoutMs: 30_000 },
      ],
    });

    await commitRepositoryFile(repositoryPath, '.orbit.yml', 'version: 1\ngates:\n  - id: custom\n    command: node --test\n    timeoutMs: 5000\n');
    const updated = await stack.app.inject({ method: 'GET', url: `/api/projects/${projectId}/config`, cookies: { orbit_session: cookie } });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().config.gates).toEqual([{ id: 'custom', command: 'node --test', timeoutMs: 5000 }]);

    await commitRepositoryFile(repositoryPath, '.orbit.yml', 'version: 2\ngates: []\n');
    const invalid = await stack.app.inject({ method: 'GET', url: `/api/projects/${projectId}/config`, cookies: { orbit_session: cookie } });
    expect(invalid.statusCode).toBe(400);
    const invalidError = apiErrorSchema.parse(invalid.json()).error;
    expect(invalidError.code).toBe('ORBIT_CONFIG_INVALID');
    expect(Array.isArray(invalidError.details)).toBe(true);
    expect(invalid.body).not.toContain(repositoryPath);

    await commitRepositoryFile(repositoryPath, '.orbit.yml', null);
    const missing = await stack.app.inject({ method: 'GET', url: `/api/projects/${projectId}/config`, cookies: { orbit_session: cookie } });
    expect(missing.statusCode).toBe(404);
    expect(apiErrorSchema.parse(missing.json()).error.code).toBe('ORBIT_CONFIG_NOT_FOUND');
  });
});
