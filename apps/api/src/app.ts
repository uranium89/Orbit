import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { approvalRequestSchema, idempotencyKeySchema, loginRequestSchema, mergeRequestSchema, openApiDocument, projectRequestSchema, storyRequestSchema, type RunEventDto } from '@orbit/contracts';
import { createManagedRepository, OrbitStore, type UserRecord } from '@orbit/database';
import { ZodError, z } from 'zod';

import { hashPassword, verifyPassword } from './auth/password.ts';
import { createSessionToken, hashSessionToken } from './auth/session.ts';
import type { AppConfig } from './config.ts';
import { publicProject, publicRun } from './dto.ts';
import { mergeApprovedCommit } from './git/merge.ts';

const idParamsSchema = z.object({ projectId: z.uuid() });
const storyParamsSchema = z.object({ storyId: z.uuid() });
const runParamsSchema = z.object({ runId: z.uuid() });

declare module 'fastify' {
  interface FastifyInstance {
    orbitConfig: AppConfig;
    store: OrbitStore;
  }
  interface FastifyRequest {
    orbitUser: UserRecord;
  }
}

function parse<T>(schema: { parse(value: unknown): T }, value: unknown): T {
  return schema.parse(value);
}

async function authenticate(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = request.cookies.orbit_session;
  if (!token) return reply.status(401).send({ error: { code: 'UNAUTHENTICATED', message: 'Log in to continue.' } });
  const user = await request.server.store.findSessionUser(hashSessionToken(token));
  if (!user) return reply.status(401).send({ error: { code: 'UNAUTHENTICATED', message: 'Your session has expired. Log in again.' } });
  request.orbitUser = user;
}

export async function createApp(options: { config: AppConfig; logger: boolean }): Promise<FastifyInstance> {
  const app = Fastify({ logger: options.logger, bodyLimit: 1_048_576, trustProxy: false });
  const store = new OrbitStore(options.config.databaseUrl);
  app.decorate('orbitConfig', options.config);
  app.decorate('store', store);
  await app.register(cookie);
  await app.register(rateLimit, { global: false });

  app.addHook('onRequest', async (request, reply) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) {
      const fetchSite = request.headers['sec-fetch-site'];
      if (fetchSite === 'cross-site') return reply.status(403).send({ error: { code: 'CROSS_SITE_REQUEST', message: 'Cross-site requests are not allowed.' } });
      const origin = request.headers.origin;
      if (origin && new URL(origin).host !== request.headers.host) {
        return reply.status(403).send({ error: { code: 'CROSS_SITE_REQUEST', message: 'Cross-site requests are not allowed.' } });
      }
    }
  });

  app.addHook('onClose', async () => {
    await store.close();
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.status(400).send({ error: { code: 'VALIDATION_ERROR', message: 'Check the submitted fields.', details: error.issues.map((issue) => ({ path: issue.path, message: issue.message })) } });
    }
    const code = error instanceof Error ? error.message : '';
    if (code === 'RUN_NOT_FOUND') return reply.status(404).send({ error: { code, message: 'Run not found.' } });
    if (['STALE_APPROVAL', 'RUN_NOT_MERGEABLE', 'RUN_IDEMPOTENCY_CONFLICT', 'RUN_NOT_MERGING'].includes(code)) {
      return reply.status(409).send({ error: { code, message: 'The run changed or is not ready for that action. Reload the evidence.' } });
    }
    const errorStatus = (error as { statusCode?: unknown }).statusCode;
    const statusCode = typeof errorStatus === 'number' ? errorStatus : 500;
    if (statusCode >= 500) request.log.error({ message: error instanceof Error ? error.message : 'Unknown error' }, 'Request failed');
    return reply.status(statusCode).send({ error: { code: statusCode >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST', message: statusCode >= 500 ? 'The request could not be completed.' : 'The request is invalid.' } });
  });

  app.setNotFoundHandler((_request, reply) => reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Resource not found.' } }));

  app.get('/health/live', async () => ({ status: 'ok', service: 'orbit-api' }));
  app.get('/health/ready', async (_request, reply) => {
    try {
      await store.ping();
      return { status: 'ready', database: 'connected' };
    } catch {
      return reply.status(503).send({ status: 'unavailable', database: 'disconnected' });
    }
  });
  app.get('/api/openapi.json', async () => openApiDocument);

  app.post('/api/auth/login', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (request, reply) => {
    const input = parse(loginRequestSchema, request.body);
    const user = await store.findUserByEmail(input.email);
    if (!user) {
      await hashPassword(input.password);
      return reply.status(401).send({ error: { code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' } });
    }
    if (!await verifyPassword(input.password, user.passwordHash)) {
      return reply.status(401).send({ error: { code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' } });
    }
    const token = createSessionToken();
    await store.createSession(hashSessionToken(token), user.id, new Date(Date.now() + 12 * 60 * 60 * 1000));
    reply.setCookie('orbit_session', token, { httpOnly: true, sameSite: 'strict', secure: options.config.cookieSecure, path: '/', maxAge: 12 * 60 * 60 });
    return { user: { id: user.id, email: user.email } };
  });

  app.post('/api/auth/logout', { preHandler: authenticate }, async (request, reply) => {
    const token = request.cookies.orbit_session!;
    await store.deleteSession(hashSessionToken(token));
    reply.clearCookie('orbit_session', { path: '/' });
    return reply.status(204).send();
  });

  app.get('/api/auth/me', { preHandler: authenticate }, async (request) => ({ user: { id: request.orbitUser.id, email: request.orbitUser.email } }));

  app.get('/api/projects', { preHandler: authenticate }, async (request) => {
    const projects = await store.listProjects(request.orbitUser.id);
    return { projects: projects.map(publicProject) };
  });

  app.post('/api/projects', { preHandler: authenticate }, async (request, reply) => {
    const input = parse(projectRequestSchema, request.body);
    const projectId = randomUUID();
    const repositoryPath = await createManagedRepository(options.config.repositoryRoot, projectId);
    const project = await store.createProject(projectId, request.orbitUser.id, input.name, repositoryPath);
    return reply.status(201).send({ project: publicProject(project) });
  });

  app.get('/api/projects/:projectId/stories', { preHandler: authenticate }, async (request, reply) => {
    const { projectId } = parse(idParamsSchema, request.params);
    if (!await store.getProject(projectId, request.orbitUser.id)) return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Project not found.' } });
    return { stories: await store.listStories(projectId) };
  });

  app.post('/api/projects/:projectId/stories', { preHandler: authenticate }, async (request, reply) => {
    const { projectId } = parse(idParamsSchema, request.params);
    if (!await store.getProject(projectId, request.orbitUser.id)) return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Project not found.' } });
    const story = await store.createStory(projectId, parse(storyRequestSchema, request.body));
    return reply.status(201).send({ story });
  });

  app.get('/api/projects/:projectId/runs', { preHandler: authenticate }, async (request, reply) => {
    const { projectId } = parse(idParamsSchema, request.params);
    if (!await store.getProject(projectId, request.orbitUser.id)) return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Project not found.' } });
    const runs = await store.listRuns(projectId);
    return { runs: runs.map(publicRun) };
  });

  app.post('/api/stories/:storyId/runs', { preHandler: authenticate }, async (request, reply) => {
    const { storyId } = parse(storyParamsSchema, request.params);
    const idempotencyKey = parse(idempotencyKeySchema, request.headers['idempotency-key']);
    const story = await store.getStory(storyId, request.orbitUser.id);
    if (!story) return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Story not found.' } });
    const result = await store.createRun({ id: randomUUID(), projectId: story.projectId, storyId, idempotencyKey });
    if (result.created) await store.appendEvent(result.run.id, 'run.queued', { storyTitle: story.title });
    return reply.status(result.created ? 201 : 200).send({ run: publicRun(result.run), idempotentReplay: !result.created });
  });

  app.get('/api/runs/:runId', { preHandler: authenticate }, async (request, reply) => {
    const { runId } = parse(runParamsSchema, request.params);
    const run = await store.getRun(runId, request.orbitUser.id);
    if (!run) return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Run not found.' } });
    return { run: publicRun(run) };
  });

  app.get('/api/runs/:runId/events', { preHandler: authenticate }, async (request, reply) => {
    const { runId } = parse(runParamsSchema, request.params);
    const run = await store.getRun(runId, request.orbitUser.id);
    if (!run) return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Run not found.' } });
    const query = z.object({ after: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(500).default(500) }).parse(request.query);
    if (request.headers.accept?.includes('text/event-stream')) {
      reply.hijack();
      reply.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      let after = Number(request.headers['last-event-id'] ?? query.after);
      let closed = false;
      let polling = false;
      const writeEvents = (events: RunEventDto[]) => {
        for (const event of events) {
          reply.raw.write(`id: ${event.sequence}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
          after = event.sequence;
        }
      };
      writeEvents(await store.listEvents(runId, after));
      const timer = setInterval(async () => {
        if (closed || polling) return;
        polling = true;
        try {
          const events = await store.listEvents(runId, after);
          writeEvents(events);
          const current = await store.getRun(runId);
          if (current && ['MERGED', 'FAILED'].includes(current.status)) {
            clearInterval(timer);
            reply.raw.end();
          } else if (events.length === 0) {
            reply.raw.write(': keepalive\n\n');
          }
        } catch {
          reply.raw.write('event: stream.error\ndata: {"message":"Event replay failed; reconnect to retry."}\n\n');
        } finally {
          polling = false;
        }
      }, 500);
      request.raw.once('close', () => { closed = true; clearInterval(timer); });
      return;
    }
    return { events: await store.listEvents(runId, query.after, query.limit) };
  });

  app.get('/api/runs/:runId/evidence', { preHandler: authenticate }, async (request, reply) => {
    const { runId } = parse(runParamsSchema, request.params);
    if (!await store.getRun(runId, request.orbitUser.id)) return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Run not found.' } });
    const evidence = await store.getEvidence(runId);
    if (!evidence) return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Run not found.' } });
    return { evidence: { ...evidence, run: publicRun(evidence.run) } };
  });

  app.post('/api/runs/:runId/approval', { preHandler: authenticate }, async (request, reply) => {
    const { runId } = parse(runParamsSchema, request.params);
    if (!await store.getRun(runId, request.orbitUser.id)) return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Run not found.' } });
    const { commitSha } = parse(approvalRequestSchema, request.body);
    const run = await store.recordApproval(runId, request.orbitUser.id, commitSha);
    await store.appendEvent(runId, 'human.approved', { userId: request.orbitUser.id, commitSha });
    return { run: publicRun(run) };
  });

  app.post('/api/runs/:runId/merge', { preHandler: authenticate }, async (request, reply) => {
    const { runId } = parse(runParamsSchema, request.params);
    const owned = await store.getRun(runId, request.orbitUser.id);
    if (!owned) return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Run not found.' } });
    const { commitSha } = parse(mergeRequestSchema, request.body);
    const project = await store.getProject(owned.projectId, request.orbitUser.id);
    if (!project) return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Project not found.' } });
    const run = await store.beginMerge(runId, request.orbitUser.id, commitSha);
    await store.appendEvent(runId, 'merge.started', { commitSha });
    try {
      const mergedCommitSha = await mergeApprovedCommit(project.repositoryPath, run);
      await store.finishMerge(runId, mergedCommitSha);
      await store.appendEvent(runId, 'merge.completed', { commitSha, mergedCommitSha });
      return { run: publicRun({ ...run, status: 'MERGED', mergedCommitSha }) };
    } catch (error) {
      await store.failMerge(runId, error instanceof Error ? error.message : 'Merge failed');
      await store.appendEvent(runId, 'merge.failed', { message: 'The approved commit could not be merged. Reload the run.' });
      throw error;
    }
  });

  await app.ready();
  return app;
}
