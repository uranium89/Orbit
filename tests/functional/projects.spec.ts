import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { hashPassword } from '../../apps/api/src/auth/password';
import { apiErrorSchema, projectResponseSchema, storyResponseSchema } from '../../packages/contracts/src/index';
import { createProjectAndStory, startTestStack, type TestStack } from '../helpers/stack';

let stack: TestStack;
beforeAll(async () => {
  stack = await startTestStack();
}, 60_000);
afterAll(async () => {
  await stack?.close();
});

describe('project and refined-story REST workflow', () => {
  it('creates and retrieves a project and its refined story by id', async () => {
    const cookie = await stack.sessionFor('admin@example.com');
    const { projectId, storyId } = await createProjectAndStory(stack, cookie);

    const project = await stack.app.inject({ method: 'GET', url: `/api/projects/${projectId}`, cookies: { orbit_session: cookie } });
    expect(project.statusCode).toBe(200);
    expect(projectResponseSchema.parse(project.json()).project).toMatchObject({ id: projectId, defaultBranch: 'main' });

    const story = await stack.app.inject({ method: 'GET', url: `/api/projects/${projectId}/stories/${storyId}`, cookies: { orbit_session: cookie } });
    expect(story.statusCode).toBe(200);
    const parsed = storyResponseSchema.parse(story.json()).story;
    expect(parsed.id).toBe(storyId);
    expect(parsed.projectId).toBe(projectId);
    expect(parsed.refinedStory).toContain(parsed.title);
    expect(parsed.refinedStory).toContain(parsed.acceptanceCriteria);
  });

  it('shares only joined projects and keeps nested story ids project-scoped', async () => {
    const ownerCookie = await stack.sessionFor('admin@example.com');
    const shared = await createProjectAndStory(stack, ownerCookie);
    const privateProject = await createProjectAndStory(stack, ownerCookie);

    const member = await stack.app.store.ensureUser('projects-member@example.com', await hashPassword('member-test-password'));
    await stack.app.store.addProjectMember(shared.projectId, member.id);
    const memberCookie = await stack.sessionFor('projects-member@example.com');

    expect((await stack.app.inject({ method: 'GET', url: `/api/projects/${shared.projectId}`, cookies: { orbit_session: memberCookie } })).statusCode).toBe(
      200,
    );
    expect(
      (await stack.app.inject({ method: 'GET', url: `/api/projects/${shared.projectId}/stories/${shared.storyId}`, cookies: { orbit_session: memberCookie } }))
        .statusCode,
    ).toBe(200);
    expect(
      (await stack.app.inject({ method: 'GET', url: `/api/projects/${privateProject.projectId}`, cookies: { orbit_session: memberCookie } })).statusCode,
    ).toBe(404);
    expect(
      (
        await stack.app.inject({
          method: 'GET',
          url: `/api/projects/${privateProject.projectId}/stories/${privateProject.storyId}`,
          cookies: { orbit_session: memberCookie },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (await stack.app.inject({ method: 'GET', url: `/api/projects/${shared.projectId}/config`, cookies: { orbit_session: memberCookie } })).statusCode,
    ).toBe(200);

    // Joining the second project must not make the first project's path accept its story id.
    await stack.app.store.addProjectMember(privateProject.projectId, member.id);
    expect(
      (
        await stack.app.inject({
          method: 'GET',
          url: `/api/projects/${privateProject.projectId}/stories/${privateProject.storyId}`,
          cookies: { orbit_session: memberCookie },
        })
      ).statusCode,
    ).toBe(200);
    const swapped = await stack.app.inject({
      method: 'GET',
      url: `/api/projects/${shared.projectId}/stories/${privateProject.storyId}`,
      cookies: { orbit_session: memberCookie },
    });
    expect(swapped.statusCode).toBe(404);
    expect(swapped.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Resource not found.' } });

    await stack.app.store.ensureUser('projects-outsider@example.com', await hashPassword('outsider-test-password'));
    const outsiderCookie = await stack.sessionFor('projects-outsider@example.com');
    expect(
      (await stack.app.inject({ method: 'GET', url: `/api/projects/${shared.projectId}/config`, cookies: { orbit_session: outsiderCookie } })).statusCode,
    ).toBe(404);
    expect(
      (
        await stack.app.inject({
          method: 'GET',
          url: `/api/projects/${shared.projectId}/stories/${shared.storyId}`,
          cookies: { orbit_session: outsiderCookie },
        })
      ).statusCode,
    ).toBe(404);
  });

  it('returns one consistent validation error shape and writes nothing', async () => {
    const cookie = await stack.sessionFor('admin@example.com');
    const { projectId } = await createProjectAndStory(stack, cookie);
    const before = (await stack.app.store.pool.query('SELECT count(*)::int AS count FROM stories')).rows[0]!.count as number;

    const response = await stack.app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/stories`,
      cookies: { orbit_session: cookie },
      payload: { title: 'ok title', description: 'too short', acceptanceCriteria: 'ok' },
    });
    expect(response.statusCode).toBe(400);
    expect(apiErrorSchema.parse(response.json())).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
    expect((await stack.app.store.pool.query('SELECT count(*)::int AS count FROM stories')).rows[0]!.count).toBe(before);
  });
});
