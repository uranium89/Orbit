import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createProjectAndStory, startTestStack, type TestStack } from '../helpers/stack';

let stack: TestStack;
beforeAll(async () => {
  stack = await startTestStack();
}, 60_000);
afterAll(async () => {
  await stack?.close();
});

const injection = "Robert'); DROP TABLE runs;--";
const injectionComment = "' OR 1=1; --";

async function dispatch(cookie: string, storyId: string, key = randomUUID()): Promise<string> {
  const response = await stack.app.inject({
    method: 'POST',
    url: `/api/stories/${storyId}/runs`,
    cookies: { orbit_session: cookie },
    headers: { 'idempotency-key': key },
  });
  expect(response.statusCode).toBe(201);
  return response.json().run.id as string;
}

async function tableStillExists(name: string): Promise<boolean> {
  const result = await stack.app.store.pool.query('SELECT to_regclass($1) AS table', [`public.${name}`]);
  return result.rows[0]!.table !== null;
}

describe('SQL injection regression across API and agent-controlled content', () => {
  it('stores and returns hostile free text as data, leaving the schema intact', async () => {
    const cookie = await stack.login();
    const project = await stack.app.inject({
      method: 'POST',
      url: '/api/projects',
      cookies: { orbit_session: cookie },
      payload: { name: injection },
    });
    expect(project.statusCode).toBe(201);
    const projectId = project.json().project.id as string;
    expect(project.json().project.name).toBe(injection);

    const story = await stack.app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/stories`,
      cookies: { orbit_session: cookie },
      payload: {
        title: `Title ${injection}`,
        description: `Description ${injection} stays a value.`,
        acceptanceCriteria: `Criteria ${injectionComment}`,
      },
    });
    expect(story.statusCode).toBe(201);
    const storyId = story.json().story.id as string;

    const readStory = await stack.app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/stories/${storyId}`,
      cookies: { orbit_session: cookie },
    });
    expect(readStory.statusCode).toBe(200);
    expect(readStory.json().story).toMatchObject({
      title: `Title ${injection}`,
      description: `Description ${injection} stays a value.`,
      acceptanceCriteria: `Criteria ${injectionComment}`,
    });

    const projects = await stack.app.inject({ method: 'GET', url: '/api/projects', cookies: { orbit_session: cookie } });
    expect(projects.json().projects).toEqual(expect.arrayContaining([expect.objectContaining({ id: projectId, name: injection })]));
    expect(await tableStillExists('runs')).toBe(true);
    expect(await tableStillExists('stories')).toBe(true);
    expect(await tableStillExists('projects')).toBe(true);
  });

  it('rejects hostile identifiers, query parameters and idempotency keys before they reach SQL', async () => {
    const cookie = await stack.login();
    const { storyId } = await createProjectAndStory(stack, cookie);
    const runId = await dispatch(cookie, storyId);

    const encoded = encodeURIComponent(injection);
    const hostileRequests = [
      { method: 'GET' as const, url: `/api/projects/${encoded}/stories` },
      { method: 'GET' as const, url: `/api/runs/${encoded}` },
      { method: 'GET' as const, url: `/api/runs/${encoded}/events` },
      { method: 'GET' as const, url: `/api/runs/${runId}/events?after=${encoded}&limit=1` },
      { method: 'GET' as const, url: `/api/runs/${runId}/events?after=0&limit=${encoded}` },
      { method: 'POST' as const, url: `/api/stories/${storyId}/runs` },
    ];
    for (const request of hostileRequests) {
      const response = await stack.app.inject({
        ...request,
        cookies: { orbit_session: cookie },
        headers: { 'idempotency-key': injection },
      });
      expect(response.statusCode, `${request.method} ${request.url}`).toBe(400);
      expect(response.body).not.toMatch(/syntax error|pg_|postgres/i);
    }

    expect((await stack.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: injection, password: 'x' } })).statusCode).toBe(400);
    expect(await stack.app.store.findUserByEmail(injection)).toBeNull();
    expect((await stack.app.store.getRun(runId))!.id).toBe(runId);
    expect(await tableStillExists('run_events')).toBe(true);
  });

  it('keeps agent-controlled event payloads inert and retrievable exactly', async () => {
    const cookie = await stack.login();
    const { storyId } = await createProjectAndStory(stack, cookie);
    const runId = await dispatch(cookie, storyId);
    const payload = { message: injection, nested: { query: injectionComment }, lines: [injection, injectionComment] };
    await stack.app.store.appendEvent(runId, 'agent.message', payload);

    const events = await stack.app.inject({ method: 'GET', url: `/api/runs/${runId}/events`, cookies: { orbit_session: cookie } });
    expect(events.statusCode).toBe(200);
    const stored = (events.json().events as Array<{ type: string; payload: unknown }>).find((event) => event.type === 'agent.message');
    expect(stored?.payload).toEqual(payload);
    expect(await tableStillExists('runs')).toBe(true);
  });
});
