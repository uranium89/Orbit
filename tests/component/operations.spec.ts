import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createManagedRepository,
  createBackup,
  defaultProcessRunner,
  git,
  listBackups,
  OperationError,
  OrbitStore,
  restoreBackup,
  rollbackDatabase,
  upgradeDatabase,
  verifyBackup,
  type BackupManifest,
  type CreateBackupResult,
  type OperationsTools,
  type ProcessRunner,
  type ToolConnection,
} from '../../packages/database/src/index';
import { createProjectAndStory, startTestStack, type TestStack } from '../helpers/stack';

let stack: TestStack;
let tools: OperationsTools;
let toolConnection: ToolConnection;
let backupRoot: string;
let backup: CreateBackupResult;
let manifest: BackupManifest;
let projectId: string;
let storyId: string;
let runId: string;
let originalHead: string;

function databaseUrlWith(url: string, database: string): string {
  const copy = new URL(url);
  copy.pathname = `/${database}`;
  return copy.toString();
}

function dockerTools(stack: TestStack): { tools: OperationsTools; toolConnection: ToolConnection } {
  // The testcontainer image owns the matching pg_dump/pg_restore binaries.
  // PGPASSWORD is forwarded by name, so it never appears in argv.
  const prefix = ['exec', '-i', '-e', 'PGPASSWORD', stack.containerId];
  return {
    tools: {
      pgDump: { command: 'docker', prefix: [...prefix, 'pg_dump'] },
      pgRestore: { command: 'docker', prefix: [...prefix, 'pg_restore'] },
      git: { command: 'git' },
    },
    toolConnection: { host: '127.0.0.1', port: 5432 },
  };
}

beforeAll(async () => {
  stack = await startTestStack();
  const configured = dockerTools(stack);
  tools = configured.tools;
  toolConnection = configured.toolConnection;
  const cookie = await stack.login();
  const created = await createProjectAndStory(stack, cookie);
  projectId = created.projectId;
  storyId = created.storyId;
  const run = await stack.app.store.createRun({ id: randomUUID(), projectId, storyId, idempotencyKey: `backup-drill-${randomUUID()}` });
  runId = run.run.id;
  await stack.app.store.claimRun('backup-drill-worker', 60);
  await stack.app.store.setTesting(runId, 'backup-drill-worker');
  await stack.app.store.completeRun({
    runId,
    workerId: 'backup-drill-worker',
    commitSha: 'a'.repeat(40),
    gates: [{ id: 'tests', status: 'passed', output: 'ok' }],
    reviewStatus: 'approved',
    reviewSummary: 'Independent review approved',
    diff: 'diff --git a/agent.js b/agent.js\n+export const value = 1;\n',
    diffStat: '1 file changed, 1 insertion(+)',
    baseCommitSha: 'b'.repeat(40),
  });
  await stack.app.store.appendEvent(runId, 'evidence.ready', { commitSha: 'a'.repeat(40) });

  const repositoryPath = join(stack.repositoryRoot, `${projectId}.git`);
  originalHead = await git(['--git-dir', repositoryPath, 'rev-parse', '--verify', 'refs/heads/main']);
  backupRoot = await mkdtemp(join(tmpdir(), 'orbit-backup-root-'));
  backup = await createBackup({
    databaseUrl: stack.config.databaseUrl,
    repositoryRoot: stack.repositoryRoot,
    backupRoot,
    tools,
    toolConnection,
    now: new Date('2026-01-02T03:04:05.000Z'),
  });
  manifest = await verifyBackup(backup.path, { tools });
}, 180_000);

afterAll(async () => {
  await stack?.close();
  if (backupRoot) await rm(backupRoot, { recursive: true, force: true });
});

describe('PostgreSQL and managed-repository backup drill', () => {
  it('restores users, projects, stories, runs, evidence and repositories into a fresh database and directory', async () => {
    const rawManifest = await readFile(join(backup.path, 'manifest.json'), 'utf8');
    expect(rawManifest).not.toContain('integration-only');
    expect(rawManifest).not.toContain(stack.config.databaseUrl);
    expect(manifest.repositories).toHaveLength(1);
    expect(manifest.source.counts).toMatchObject({ users: 1, projects: 1, stories: 1, runs: 1, quality_gates: 1, run_evidence: 1 });

    const freshDatabase = `orbit_restore_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const freshUrl = databaseUrlWith(stack.config.databaseUrl, freshDatabase);
    const freshRepositoryRoot = await mkdtemp(join(tmpdir(), 'orbit-restored-repositories-'));
    try {
      const result = await restoreBackup({
        databaseUrl: freshUrl,
        repositoryRoot: freshRepositoryRoot,
        backupDir: backup.path,
        tools,
        toolConnection,
        now: new Date('2026-01-02T04:05:06.000Z'),
      });
      expect(result.database.name).toBe(freshDatabase);
      expect(result.repositories.restored).toHaveLength(1);
      expect(result.applicationReads).toMatchObject({ users: 1, projects: 1, stories: 1, runs: 1 });

      const store = new OrbitStore(freshUrl);
      try {
        const user = await store.findUserByEmail('admin@example.com');
        expect(user).not.toBeNull();
        const projects = await store.listProjects(user!.id);
        expect(projects.map((project) => project.id)).toContain(projectId);
        const project = projects.find((entry) => entry.id === projectId)!;
        expect(project.repositoryPath).toBe(join(freshRepositoryRoot, `${projectId}.git`));
        expect((await store.listStories(projectId)).map((story) => story.id)).toContain(storyId);
        expect(await store.getRun(runId, user!.id)).toMatchObject({ id: runId, status: 'AWAITING_APPROVAL', reviewStatus: 'approved' });
        const evidence = await store.getEvidence(runId);
        expect(evidence?.gates).toEqual([expect.objectContaining({ id: 'tests', status: 'passed' })]);
        expect(evidence?.diff).toContain('export const value = 1');
        expect(await store.listEvents(runId)).toEqual([expect.objectContaining({ type: 'evidence.ready' })]);
      } finally {
        await store.close();
      }

      const restoredRepository = join(freshRepositoryRoot, `${projectId}.git`);
      expect(await git(['--git-dir', restoredRepository, 'rev-parse', '--verify', 'refs/heads/main'])).toBe(originalHead);
      await expect(git(['--git-dir', restoredRepository, 'fsck', '--strict', '--no-progress'])).resolves.toBeTypeOf('string');
    } finally {
      await rm(freshRepositoryRoot, { recursive: true, force: true });
      const maintenance = new Client({ connectionString: databaseUrlWith(stack.config.databaseUrl, 'postgres') });
      await maintenance.connect();
      await maintenance.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()', [freshDatabase]);
      await maintenance.query(`DROP DATABASE IF EXISTS "${freshDatabase}"`);
      await maintenance.end();
    }
  }, 180_000);

  it('fails an interrupted backup without touching the last known-good backup', async () => {
    const interruptedRunner: ProcessRunner = async (spec, args, options) => {
      if (spec.prefix?.includes('pg_dump')) throw new OperationError('COMMAND_FAILED', 'simulated pg_dump interruption');
      return defaultProcessRunner(spec, args, options);
    };
    await expect(
      createBackup({
        databaseUrl: stack.config.databaseUrl,
        repositoryRoot: stack.repositoryRoot,
        backupRoot,
        tools,
        toolConnection,
        runner: interruptedRunner,
        now: new Date('2026-01-03T00:00:00.000Z'),
      }),
    ).rejects.toThrow(/simulated pg_dump interruption/);
    expect(await listBackups(backupRoot)).toHaveLength(1);
    expect((await readdir(backupRoot)).filter((name) => name.startsWith('.partial-'))).toEqual([]);
    expect(await verifyBackup(backup.path, { tools })).toMatchObject({ createdAt: backup.manifest.createdAt });
  }, 60_000);

  it('refuses to replace a non-empty database without --replace and leaves the deployment intact', async () => {
    await expect(
      restoreBackup({
        databaseUrl: stack.config.databaseUrl,
        repositoryRoot: stack.repositoryRoot,
        backupDir: backup.path,
        tools,
        toolConnection,
        now: new Date('2026-01-04T00:00:00.000Z'),
      }),
    ).rejects.toThrow(/RESTORE_TARGET_NOT_EMPTY/);
    const count = await stack.app.store.pool.query('SELECT count(*)::int AS count FROM runs');
    expect(count.rows[0]?.count).toBe(1);
    expect(await git(['--git-dir', join(stack.repositoryRoot, `${projectId}.git`), 'rev-parse', '--verify', 'refs/heads/main'])).toBe(originalHead);
  }, 180_000);

  it('upgrades the previous released schema, preserves data, and rolls back only through a verified backup', async () => {
    const sourceDatabase = `orbit_upgrade_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const sourceUrl = databaseUrlWith(stack.config.databaseUrl, sourceDatabase);
    const sourceRepositoryRoot = await mkdtemp(join(tmpdir(), 'orbit-upgrade-repositories-'));
    const upgradeBackupRoot = await mkdtemp(join(tmpdir(), 'orbit-upgrade-backups-'));
    const maintenance = new Client({ connectionString: databaseUrlWith(stack.config.databaseUrl, 'postgres') });
    await maintenance.connect();
    await maintenance.query(`CREATE DATABASE "${sourceDatabase}"`);
    const source = new Client({ connectionString: sourceUrl });
    await source.connect();
    const userId = randomUUID();
    const upgradeProjectId = randomUUID();
    const upgradeStoryId = randomUUID();
    const upgradeRunId = randomUUID();
    try {
      await source.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
      for (const name of ['001_initial.sql', '002_project_members.sql', '003_run_transitions.sql']) {
        await source.query(await readFile(resolve('packages/database/migrations', name), 'utf8'));
        await source.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
      }
      await createManagedRepository(sourceRepositoryRoot, upgradeProjectId);
      await source.query('INSERT INTO users (id, email, password_hash) VALUES ($1, $2, $3)', [userId, 'upgrade@example.com', 'hash']);
      await source.query('INSERT INTO projects (id, owner_id, name, repository_path) VALUES ($1, $2, $3, $4)', [
        upgradeProjectId,
        userId,
        'Upgrade project',
        join(sourceRepositoryRoot, `${upgradeProjectId}.git`),
      ]);
      await source.query('INSERT INTO stories (id, project_id, title, description, acceptance_criteria, refined_story) VALUES ($1, $2, $3, $4, $5, $6)', [
        upgradeStoryId,
        upgradeProjectId,
        'Keep my data',
        'A story created before the upgrade',
        'Data survives',
        'Keep my data',
      ]);
      await source.query("INSERT INTO runs (id, project_id, story_id, status, idempotency_key, branch_name) VALUES ($1, $2, $3, 'QUEUED', $4, $5)", [
        upgradeRunId,
        upgradeProjectId,
        upgradeStoryId,
        'upgrade-run',
        `run/${upgradeRunId}`,
      ]);

      const upgraded = await upgradeDatabase({
        databaseUrl: sourceUrl,
        repositoryRoot: sourceRepositoryRoot,
        backupRoot: upgradeBackupRoot,
        tools,
        toolConnection,
        now: new Date('2026-01-05T00:00:00.000Z'),
      });
      expect(upgraded.appliedMigrations).toEqual(['001_initial.sql', '002_project_members.sql', '003_run_transitions.sql', '004_merge_evidence.sql']);
      const column = await source.query("SELECT 1 FROM information_schema.columns WHERE table_name = 'runs' AND column_name = 'base_commit_sha'");
      expect(column.rowCount).toBe(1);
      expect((await source.query('SELECT count(*)::int AS count FROM runs')).rows[0]?.count).toBe(1);

      // Rollback replaces the database, so the old connection is terminated by design.
      await source.end();
      const rolledBack = await rollbackDatabase({
        databaseUrl: sourceUrl,
        repositoryRoot: sourceRepositoryRoot,
        backupRoot: upgradeBackupRoot,
        backupDir: upgraded.backup.path,
        tools,
        toolConnection,
        now: new Date('2026-01-06T00:00:00.000Z'),
      });
      expect(rolledBack.safetyBackup.manifest.source.schemaMigrations).toHaveLength(4);
      const restored = new Client({ connectionString: sourceUrl });
      await restored.connect();
      try {
        const migrations = await restored.query('SELECT name FROM schema_migrations ORDER BY name');
        expect(migrations.rows.map((row) => row.name)).toEqual(['001_initial.sql', '002_project_members.sql', '003_run_transitions.sql']);
        expect((await restored.query('SELECT count(*)::int AS count FROM users')).rows[0]?.count).toBe(1);
        expect((await restored.query('SELECT count(*)::int AS count FROM runs')).rows[0]?.count).toBe(1);
      } finally {
        await restored.end();
      }
    } finally {
      await source.end().catch(() => undefined);
      await maintenance.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()', [sourceDatabase]);
      await maintenance.query(`DROP DATABASE IF EXISTS "${sourceDatabase}"`);
      await maintenance.end();
      await rm(sourceRepositoryRoot, { recursive: true, force: true });
      await rm(upgradeBackupRoot, { recursive: true, force: true });
    }
  }, 240_000);

  it('refuses a rollback target whose schema is newer than this application', async () => {
    const tamperedParent = await mkdtemp(join(tmpdir(), 'orbit-tampered-backup-'));
    const tamperedRoot = join(tamperedParent, 'backup-tampered');
    try {
      await cp(backup.path, tamperedRoot, { recursive: true });
      const raw = JSON.parse(await readFile(join(backup.path, 'manifest.json'), 'utf8')) as BackupManifest;
      const tampered = {
        ...raw,
        source: { ...raw.source, schemaMigrations: [...raw.source.schemaMigrations, '999_future.sql'], latestMigration: '999_future.sql' },
      };
      await writeFile(join(tamperedRoot, 'manifest.json'), JSON.stringify(tampered));
      await expect(
        restoreBackup({
          databaseUrl: stack.config.databaseUrl,
          repositoryRoot: stack.repositoryRoot,
          backupDir: tamperedRoot,
          tools,
          toolConnection,
        }),
      ).rejects.toThrow(/RESTORE_SCHEMA_INCOMPATIBLE/);
    } finally {
      await rm(tamperedParent, { recursive: true, force: true });
    }
  }, 60_000);
});
