import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import type { FastifyInstance } from 'fastify';
import { git } from '@orbit/database';

import { createApp } from '../../apps/api/src/app';
import { hashPassword } from '../../apps/api/src/auth/password';
import { createSessionToken, hashSessionToken, SESSION_TTL_SECONDS } from '../../apps/api/src/auth/session';
import type { AppConfig } from '../../apps/api/src/config';

export const adminEmail = 'admin@example.com';
export const adminPassword = 'integration-test-password';

export interface TestStack {
  app: FastifyInstance;
  config: AppConfig;
  repositoryRoot: string;
  /** PostgreSQL testcontainer id, for tools that must run inside the server image (pg_dump/pg_restore). */
  containerId: string;
  login(email?: string, password?: string): Promise<string>;
  sessionFor(email: string): Promise<string>;
  close(): Promise<void>;
}

export async function startTestStack(): Promise<TestStack> {
  const container: StartedTestContainer = await new GenericContainer('postgres:18.1-alpine')
    .withEnvironment({ POSTGRES_USER: 'orbit', POSTGRES_PASSWORD: 'integration-only', POSTGRES_DB: 'orbit_test' })
    .withExposedPorts(5432)
    .withWaitStrategy(Wait.forLogMessage('database system is ready to accept connections', 2))
    .start();
  const repositoryRoot = await mkdtemp(resolve(tmpdir(), 'orbit-test-repositories-'));
  const config: AppConfig = {
    databaseUrl: `postgresql://orbit:integration-only@${container.getHost()}:${container.getMappedPort(5432)}/orbit_test`,
    adminEmail,
    adminPassword,
    sessionSecret: 'integration-test-session-secret-32-characters',
    repositoryRoot,
    agentMode: 'fake',
    host: '127.0.0.1',
    port: 3000,
    deploymentProfile: 'development',
    cookieSecure: false,
    trustProxy: false,
    loginAccountMaxFailures: 1_000,
    loginAccountWindowSeconds: 900,
    loginAddressMaxFailures: 10_000,
    loginAddressWindowSeconds: 900,
    authenticatedRateLimitMax: 1_000_000,
    dispatchRateLimitMax: 1_000_000,
  };
  const app = await createApp({ config, logger: false });
  await app.store.migrate();
  await app.store.ensureUser(adminEmail, await hashPassword(adminPassword));
  return {
    app,
    config,
    repositoryRoot,
    containerId: container.getId(),
    async login(email = adminEmail, password = adminPassword) {
      const response = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
      if (response.statusCode !== 200) throw new Error(`Login failed (${response.statusCode}): ${response.body}`);
      return response.cookies[0]!.value;
    },
    async sessionFor(email: string) {
      const user = await app.store.findUserByEmail(email);
      if (!user) throw new Error(`Unknown test user: ${email}`);
      const token = createSessionToken();
      await app.store.createSession(hashSessionToken(token), user.id, new Date(Date.now() + SESSION_TTL_SECONDS * 1000));
      return token;
    },
    async close() {
      await app.close();
      await container.stop();
      await rm(repositoryRoot, { recursive: true, force: true });
    },
  };
}

export async function createProjectAndStory(stack: TestStack, cookie: string): Promise<{ projectId: string; storyId: string }> {
  const projectResponse = await stack.app.inject({
    method: 'POST',
    url: '/api/projects',
    cookies: { orbit_session: cookie },
    payload: { name: 'Integration project' },
  });
  if (projectResponse.statusCode !== 201) throw new Error(projectResponse.body);
  const projectId = projectResponse.json().project.id as string;
  const storyResponse = await stack.app.inject({
    method: 'POST',
    url: `/api/projects/${projectId}/stories`,
    cookies: { orbit_session: cookie },
    payload: {
      title: 'Deliver a testable change',
      description: 'Create a small deterministic implementation with executable evidence.',
      acceptanceCriteria: 'Tests pass and a human can inspect the exact diff.',
    },
  });
  if (storyResponse.statusCode !== 201) throw new Error(storyResponse.body);
  return { projectId, storyId: storyResponse.json().story.id as string };
}

/** Commits a file change (or deletion when content is null) to a managed bare repository and returns the commit sha. */
export async function commitRepositoryFile(repositoryPath: string, file: string, content: string | null, branch = 'main'): Promise<string> {
  const workspace = await mkdtemp(resolve(tmpdir(), 'orbit-repository-edit-'));
  try {
    await git(['clone', '--no-local', repositoryPath, workspace]);
    await git(['config', 'user.email', 'orbit-test@localhost'], workspace);
    await git(['config', 'user.name', 'Orbit test'], workspace);
    if (branch !== 'main') {
      const remoteBranch = await git(['ls-remote', '--heads', 'origin', branch], workspace);
      if (remoteBranch) await git(['checkout', '-B', branch, `origin/${branch}`], workspace);
      else await git(['checkout', '-b', branch], workspace);
    }
    if (content === null) await rm(resolve(workspace, file), { force: true });
    else await writeFile(resolve(workspace, file), content);
    await git(['add', '-A'], workspace);
    await git(['commit', '-m', `Update ${file}`], workspace);
    const commitSha = await git(['rev-parse', 'HEAD'], workspace);
    await git(['push', 'origin', `HEAD:${branch}`], workspace);
    return commitSha;
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}
