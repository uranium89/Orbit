import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import {
  approvalRequestSchema,
  idempotencyKeySchema,
  loginRequestSchema,
  mergeRequestSchema,
  openApiDocument,
  OrbitConfigError,
  projectRequestSchema,
  storyRequestSchema,
  type RunEventDto,
} from '@orbit/contracts';
import { branchHead, createManagedRepository, OrbitStore, removeManagedRepository } from '@orbit/database';
import { ZodError, z } from 'zod';

import { LoginThrottle } from './auth/login-throttle.ts';
import { hashPassword, verifyPassword } from './auth/password.ts';
import { authenticate, authorizeResource } from './auth/authorization.ts';
import { SESSION_TTL_SECONDS, createSessionToken, hashSessionToken, sessionCookieOptions } from './auth/session.ts';
import type { AppConfig } from './config.ts';
import { publicProject, publicRun } from './dto.ts';
import { mergeApprovedCommit } from './git/merge.ts';
import { readProjectOrbitConfig } from './orbit-config-source.ts';

declare module 'fastify' {
  interface FastifyInstance {
    orbitConfig: AppConfig;
    store: OrbitStore;
  }
}

function parse<T>(schema: { parse(value: unknown): T }, value: unknown): T {
  return schema.parse(value);
}

const auditableDenials = ['RUN_NOT_MERGEABLE', 'STALE_APPROVAL', 'STALE_DIFF'] as const;

function denialReason(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  return (auditableDenials as readonly string[]).includes(message) ? message : 'RUN_NOT_MERGEABLE';
}

export async function createApp(options: { config: AppConfig; logger: boolean; logStream?: { write(message: string): void } }): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger
      ? {
          redact: {
            paths: [
              'req.headers.cookie',
              'req.headers.authorization',
              'req.headers["x-api-key"]',
              'req.headers["proxy-authorization"]',
              'req.body.password',
              'req.body.token',
              'req.body.secret',
              'res.headers["set-cookie"]',
            ],
            censor: '[REDACTED]',
          },
          ...(options.logStream ? { stream: options.logStream } : {}),
        }
      : false,
    bodyLimit: 1_048_576,
    // Never trust client-supplied forwarding headers by default. In production
    // exactly one reverse proxy (the HTTPS web ingress) is trusted; more hops
    // would require a deliberate code/config change.
    trustProxy: options.config.trustProxy ? (_address: string, hop: number) => hop === 0 : false,
  });
  const store = new OrbitStore(options.config.databaseUrl);
  app.decorate('orbitConfig', options.config);
  app.decorate('store', store);
  app.log.info(
    {
      event: 'api.started',
      deploymentProfile: options.config.deploymentProfile,
      trustProxy: options.config.trustProxy,
      cookieSecure: options.config.cookieSecure,
    },
    'API started',
  );
  await app.register(cookie);
  await app.register(rateLimit, { global: false });

  const loginThrottle = new LoginThrottle({
    accountMaxFailures: options.config.loginAccountMaxFailures,
    accountWindowMs: options.config.loginAccountWindowSeconds * 1000,
    addressMaxFailures: options.config.loginAddressMaxFailures,
    addressWindowMs: options.config.loginAddressWindowSeconds * 1000,
  });

  // State-changing workloads are bounded per user, not per address, so shared
  // NATs do not throttle each other and one account cannot monopolize the API.
  const authenticatedRateLimit = app.rateLimit({
    max: options.config.authenticatedRateLimitMax,
    timeWindow: '1 minute',
    keyGenerator: (request) => request.orbitUser?.id ?? request.ip,
    groupId: 'authenticated-api',
  });
  // Cost classes: count limits protect state changes and agent work, not cheap
  // reads. A read-only dashboard legitimately drives many concurrent GETs (the
  // documented 30-user scenario reaches thousands of requests per second on one
  // identity), and a request count cannot tell that apart from abuse: any finite
  // per-user read quota either throttles normal use or is meaningless. Reads stay
  // authenticated and authorized on every route, and are bounded by the HTTP
  // server and database pool capacity rather than by a per-user quota. Mutations
  // share the per-user bucket above; run dispatch has a stricter bucket of its
  // own (route config below); login keeps the account/address throttle.
  // Pre-handler order matters: authenticate first, then apply the per-user
  // bucket, then resolve the resource. Route tables below share this prefix.
  const authenticatedPreHandler = [
    authenticate,
    async (request: FastifyRequest, reply: FastifyReply) => {
      if (request.method === 'GET' || request.method === 'HEAD') return;
      return authenticatedRateLimit.call(app, request, reply);
    },
  ];

  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('x-frame-options', 'DENY');
    reply.header('content-security-policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    reply.header('cross-origin-opener-policy', 'same-origin');
    reply.header('cross-origin-resource-policy', 'same-origin');
    // HSTS only for the HTTPS production profile: sending it from plain-HTTP
    // localhost would poison the developer's browser for other local services.
    if (options.config.deploymentProfile === 'production') {
      reply.header('strict-transport-security', 'max-age=31536000; includeSubDomains');
    }
    return payload;
  });

  app.addHook('onRequest', async (request, reply) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) {
      const fetchSite = request.headers['sec-fetch-site'];
      if (fetchSite === 'cross-site') return reply.status(403).send({ error: { code: 'CROSS_SITE_REQUEST', message: 'Cross-site requests are not allowed.' } });
      const origin = request.headers.origin;
      if (origin) {
        let originHost: string | null = null;
        try {
          originHost = new URL(origin).host;
        } catch {
          originHost = null;
        }
        const expectedHost = options.config.publicOrigin ? new URL(options.config.publicOrigin).host : request.headers.host;
        if (!originHost || originHost !== expectedHost) {
          return reply.status(403).send({ error: { code: 'CROSS_SITE_REQUEST', message: 'Cross-site requests are not allowed.' } });
        }
      }
    }
  });

  app.addHook('onClose', async () => {
    await store.close();
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Check the submitted fields.',
          details: error.issues.map((issue) => ({ path: issue.path, message: issue.message })),
        },
      });
    }
    if (error instanceof OrbitConfigError) {
      return reply.status(400).send({ error: { code: error.code, message: error.message, details: error.issues } });
    }
    const code = error instanceof Error ? error.message : '';
    if (code === 'RUN_NOT_FOUND') return reply.status(404).send({ error: { code, message: 'Run not found.' } });
    if (['STALE_APPROVAL', 'STALE_DIFF', 'RUN_NOT_MERGEABLE', 'MERGE_FAILED', 'RUN_IDEMPOTENCY_CONFLICT', 'RUN_NOT_MERGING'].includes(code)) {
      return reply.status(409).send({ error: { code, message: 'The run changed or is not ready for that action. Reload the evidence.' } });
    }
    const errorStatus = (error as { statusCode?: unknown }).statusCode;
    const statusCode = typeof errorStatus === 'number' ? errorStatus : 500;
    if (statusCode >= 500) request.log.error({ message: error instanceof Error ? error.message : 'Unknown error' }, 'Request failed');
    return reply.status(statusCode).send({
      error: {
        code: statusCode >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST',
        message: statusCode >= 500 ? 'The request could not be completed.' : 'The request is invalid.',
      },
    });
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
    const throttle = loginThrottle.check(input.email, request.ip);
    if (!throttle.allowed) {
      reply.header('retry-after', String(throttle.retryAfterSeconds));
      return reply.status(429).send({ error: { code: 'TOO_MANY_ATTEMPTS', message: 'Too many sign-in attempts. Wait and try again.' } });
    }
    const user = await store.findUserByEmail(input.email);
    if (!user) {
      // Equalize the response cost for unknown accounts instead of revealing
      // existence through timing.
      await hashPassword(input.password);
      loginThrottle.recordFailure(input.email, request.ip);
      return reply.status(401).send({ error: { code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' } });
    }
    if (!(await verifyPassword(input.password, user.passwordHash))) {
      loginThrottle.recordFailure(input.email, request.ip);
      return reply.status(401).send({ error: { code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' } });
    }
    loginThrottle.recordSuccess(input.email);
    const token = createSessionToken();
    const cookieOptions = sessionCookieOptions(options.config.cookieSecure);
    await store.createSession(hashSessionToken(token), user.id, new Date(Date.now() + SESSION_TTL_SECONDS * 1000));
    reply.setCookie('orbit_session', token, cookieOptions);
    return { user: { id: user.id, email: user.email } };
  });

  app.post('/api/auth/logout', { preHandler: authenticatedPreHandler }, async (request, reply) => {
    const token = request.cookies.orbit_session!;
    await store.deleteSession(hashSessionToken(token));
    const cookieOptions = sessionCookieOptions(options.config.cookieSecure);
    reply.clearCookie('orbit_session', {
      path: cookieOptions.path,
      httpOnly: cookieOptions.httpOnly,
      sameSite: cookieOptions.sameSite,
      secure: cookieOptions.secure,
    });
    return reply.status(204).send();
  });

  app.get('/api/auth/me', { preHandler: authenticatedPreHandler }, async (request) => ({ user: { id: request.orbitUser.id, email: request.orbitUser.email } }));

  app.get('/api/projects', { preHandler: authenticatedPreHandler }, async (request) => {
    const projects = await store.listProjects(request.orbitUser.id);
    return { projects: projects.map(publicProject) };
  });

  app.get('/api/projects/:projectId', { preHandler: [...authenticatedPreHandler, authorizeResource] }, async (request) => ({
    project: publicProject(request.orbitProject!),
  }));

  app.get('/api/projects/:projectId/config', { preHandler: [...authenticatedPreHandler, authorizeResource] }, async (request, reply) => {
    const project = request.orbitProject!;
    const config = await readProjectOrbitConfig(project.repositoryPath, project.defaultBranch);
    if (!config) {
      return reply.status(404).send({ error: { code: 'ORBIT_CONFIG_NOT_FOUND', message: 'This project has no .orbit.yml on its default branch.' } });
    }
    return { config };
  });

  app.post('/api/projects', { preHandler: authenticatedPreHandler }, async (request, reply) => {
    const input = parse(projectRequestSchema, request.body);
    const projectId = randomUUID();
    const repositoryPath = await createManagedRepository(options.config.repositoryRoot, projectId);
    try {
      const project = await store.createProject(projectId, request.orbitUser.id, input.name, repositoryPath);
      return reply.status(201).send({ project: publicProject(project) });
    } catch (error) {
      // The database write is the last step: compensate so a failure cannot leave an orphan repository.
      await removeManagedRepository(options.config.repositoryRoot, projectId).catch(() => undefined);
      throw error;
    }
  });

  app.get('/api/projects/:projectId/stories', { preHandler: [...authenticatedPreHandler, authorizeResource] }, async (request) => {
    const project = request.orbitProject!;
    return { stories: await store.listStories(project.id) };
  });

  app.get('/api/projects/:projectId/stories/:storyId', { preHandler: [...authenticatedPreHandler, authorizeResource] }, async (request) => ({
    story: request.orbitStory!,
  }));

  app.post('/api/projects/:projectId/stories', { preHandler: [...authenticatedPreHandler, authorizeResource] }, async (request, reply) => {
    const project = request.orbitProject!;
    const story = await store.createStory(project.id, parse(storyRequestSchema, request.body));
    return reply.status(201).send({ story });
  });

  app.get('/api/projects/:projectId/runs', { preHandler: [...authenticatedPreHandler, authorizeResource] }, async (request) => {
    const project = request.orbitProject!;
    const runs = await store.listRuns(project.id);
    return { runs: runs.map(publicRun) };
  });

  // Run dispatch is the agent-workload boundary, so it uses its own stricter
  // per-user bucket instead of the general authenticated bucket. The route hook
  // runs after authenticate/authorize, which is why it is configured here.
  app.post(
    '/api/stories/:storyId/runs',
    {
      preHandler: [authenticate, authorizeResource],
      config: {
        rateLimit: {
          max: options.config.dispatchRateLimitMax,
          timeWindow: '1 minute',
          hook: 'preHandler',
          keyGenerator: (request) => request.orbitUser?.id ?? request.ip,
          groupId: 'run-dispatch',
        },
      },
    },
    async (request, reply) => {
      const story = request.orbitStory!;
      const idempotencyKey = parse(idempotencyKeySchema, request.headers['idempotency-key']);
      const result = await store.createRun({
        id: randomUUID(),
        projectId: story.projectId,
        storyId: story.id,
        idempotencyKey,
        actor: { type: 'user', id: request.orbitUser.id },
      });
      if (result.created) await store.appendEvent(result.run.id, 'run.queued', { storyTitle: story.title });
      return reply.status(result.created ? 201 : 200).send({ run: publicRun(result.run), idempotentReplay: !result.created });
    },
  );

  app.get('/api/runs/:runId', { preHandler: [...authenticatedPreHandler, authorizeResource] }, async (request) => {
    return { run: publicRun(request.orbitRun!) };
  });

  app.get('/api/runs/:runId/events', { preHandler: [...authenticatedPreHandler, authorizeResource] }, async (request, reply) => {
    const run = request.orbitRun!;
    const runId = run.id;
    const query = z
      .object({ after: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(500).default(500) })
      .parse(request.query);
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
      request.raw.once('close', () => {
        closed = true;
        clearInterval(timer);
      });
      return;
    }
    return { events: await store.listEvents(runId, query.after, query.limit) };
  });

  app.get('/api/runs/:runId/transitions', { preHandler: [...authenticatedPreHandler, authorizeResource] }, async (request) => ({
    transitions: await store.listTransitions(request.orbitRun!.id),
  }));

  app.get('/api/runs/:runId/evidence', { preHandler: [...authenticatedPreHandler, authorizeResource] }, async (request, reply) => {
    const evidence = await store.getEvidence(request.orbitRun!.id);
    if (!evidence) return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Resource not found.' } });
    return { evidence: { ...evidence, run: publicRun(evidence.run) } };
  });

  app.post('/api/runs/:runId/approval', { preHandler: [...authenticatedPreHandler, authorizeResource] }, async (request) => {
    const run = request.orbitRun!;
    const { commitSha } = parse(approvalRequestSchema, request.body);
    let approved;
    try {
      approved = await store.recordApproval(run.id, request.orbitUser.id, commitSha);
    } catch (error) {
      await store.appendEvent(run.id, 'approval.denied', { userId: request.orbitUser.id, commitSha, reason: denialReason(error) });
      throw error;
    }
    await store.appendEvent(run.id, 'human.approved', { userId: request.orbitUser.id, commitSha });
    return { run: publicRun(approved) };
  });

  app.post('/api/runs/:runId/merge', { preHandler: [...authenticatedPreHandler, authorizeResource] }, async (request, reply) => {
    const runId = request.orbitRun!.id;
    const { commitSha } = parse(mergeRequestSchema, request.body);
    const project = await store.getProject(request.orbitRun!.projectId, request.orbitUser.id);
    if (!project) return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Resource not found.' } });
    const currentBaseCommitSha = await branchHead(project.repositoryPath, project.defaultBranch);
    let run;
    try {
      run = await store.beginMerge(runId, request.orbitUser.id, commitSha, currentBaseCommitSha ?? '');
    } catch (error) {
      await store.appendEvent(runId, 'merge.denied', { userId: request.orbitUser.id, commitSha, reason: denialReason(error) });
      throw error;
    }
    await store.appendEvent(runId, 'merge.started', { commitSha });
    try {
      const mergedCommitSha = await mergeApprovedCommit(project.repositoryPath, run, project.defaultBranch);
      await store.finishMerge(runId, mergedCommitSha, { type: 'user', id: request.orbitUser.id });
      await store.appendEvent(runId, 'merge.completed', { commitSha, mergedCommitSha });
      return { run: publicRun({ ...run, status: 'MERGED', mergedCommitSha }) };
    } catch (error) {
      const safeCode = error instanceof Error && error.message === 'STALE_APPROVAL' ? 'STALE_APPROVAL' : 'MERGE_FAILED';
      const safeMessage =
        safeCode === 'STALE_APPROVAL' ? 'The approved commit or reviewed base changed before merge.' : 'The approved commit could not be merged or pushed.';
      await store.failMerge(runId, `${safeCode}: ${safeMessage}`, { type: 'user', id: request.orbitUser.id });
      await store.appendEvent(runId, 'merge.failed', { reason: safeCode });
      request.log.error({ code: safeCode }, 'Merge failed');
      throw new Error(safeCode);
    }
  });

  await app.ready();
  return app;
}
