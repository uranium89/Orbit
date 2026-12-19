import type { FastifyReply, FastifyRequest } from 'fastify';
import type { StoryDto } from '@orbit/contracts';
import type { ProjectRecord, RunRecord, UserRecord } from '@orbit/database';
import { z } from 'zod';

import { hashSessionToken } from './session.ts';

declare module 'fastify' {
  interface FastifyRequest {
    orbitUser: UserRecord;
    orbitProject?: ProjectRecord;
    orbitStory?: StoryDto;
    orbitRun?: RunRecord;
  }
}

const projectParamsSchema = z.object({ projectId: z.uuid() });
const storyParamsSchema = z.object({ storyId: z.uuid() });
const runParamsSchema = z.object({ runId: z.uuid() });

function notFound(reply: FastifyReply): FastifyReply {
  return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Resource not found.' } });
}

export async function authenticate(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = request.cookies.orbit_session;
  if (!token) return reply.status(401).send({ error: { code: 'UNAUTHENTICATED', message: 'Log in to continue.' } });
  const user = await request.server.store.findSessionUser(hashSessionToken(token));
  if (!user) return reply.status(401).send({ error: { code: 'UNAUTHENTICATED', message: 'Your session has expired. Log in again.' } });
  request.orbitUser = user;
}

/**
 * Single project-scoped authorization policy for every protected resource route.
 * A resource is visible only when the authenticated user has a project_members row
 * for its project. Denials intentionally look identical to missing resources.
 */
export async function authorizeResource(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const params = request.params as Record<string, unknown>;
  const store = request.server.store;
  const userId = request.orbitUser.id;

  if (params.projectId !== undefined) {
    const { projectId } = projectParamsSchema.parse(params);
    const project = await store.getProject(projectId, userId);
    if (!project) return notFound(reply);
    request.orbitProject = project;
    return;
  }

  if (params.storyId !== undefined) {
    const { storyId } = storyParamsSchema.parse(params);
    const story = await store.getStory(storyId, userId);
    if (!story) return notFound(reply);
    request.orbitStory = story;
    return;
  }

  if (params.runId !== undefined) {
    const { runId } = runParamsSchema.parse(params);
    const run = await store.getRun(runId, userId);
    if (!run) return notFound(reply);
    request.orbitRun = run;
    return;
  }

  return notFound(reply);
}
