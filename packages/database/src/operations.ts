import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';

import { Client } from 'pg';

import { gitEnvironment, managedRepositoryPath } from './git.ts';
import { assertSchemaCompatible, availableMigrations, compareSchemas, type SchemaCompatibility } from './schema.ts';
import { OrbitStore } from './store.ts';

/**
 * Backup/restore/upgrade operations for a self-hosted Orbit deployment.
 *
 * A backup is a directory containing one custom-format PostgreSQL dump, one Git
 * bundle per managed repository, and a manifest with SHA-256 checksums, the
 * applied migration names and row counts of the snapshot. The manifest never
 * contains a database URL, host, user, password or session data.
 *
 * The database dump is taken in an exported repeatable-read snapshot; Git
 * bundles are taken after it. A repository can therefore contain newer objects
 * than the database snapshot, but never miss a commit the snapshot references.
 */

export const BACKUP_FORMAT_VERSION = 1 as const;
export const DEFAULT_BACKUP_KEEP = 7;
export const DEFAULT_MINIMUM_FREE_BYTES = 512 * 1024 * 1024;

export interface CommandSpec {
  command: string;
  prefix?: readonly string[];
}

export interface OperationsTools {
  pgDump: CommandSpec;
  pgRestore: CommandSpec;
  git: CommandSpec;
}

export interface ToolConnection {
  host: string;
  port: number;
}

export interface ProcessOptions {
  stdinPath?: string;
  stdoutPath?: string;
  env?: NodeJS.ProcessEnv;
}

export interface ProcessResult {
  stdout: string;
  stderr: string;
}

export type ProcessRunner = (spec: CommandSpec, args: readonly string[], options?: ProcessOptions) => Promise<ProcessResult>;

export interface BackupFile {
  file: string;
  sha256: string;
  bytes: number;
  format: 'pg_dump-custom';
}

export interface BackupRepository {
  id: string;
  file: string;
  sha256: string;
  bytes: number;
  head: string | null;
}

export interface BackupManifest {
  format: 'orbit-backup';
  formatVersion: typeof BACKUP_FORMAT_VERSION;
  createdAt: string;
  appVersion: string;
  source: {
    schemaMigrations: string[];
    latestMigration: string | null;
    counts: Record<string, number>;
  };
  database: BackupFile;
  repositories: BackupRepository[];
  retention: { keep: number };
}

export interface CreateBackupOptions {
  databaseUrl: string;
  repositoryRoot: string;
  backupRoot: string;
  keep?: number;
  minimumFreeBytes?: number;
  label?: string;
  now?: Date;
  tools?: Partial<OperationsTools>;
  runner?: ProcessRunner;
  toolConnection?: ToolConnection;
  useSnapshot?: boolean;
}

export interface CreateBackupResult {
  path: string;
  manifest: BackupManifest;
  pruned: string[];
}

export interface RestoreBackupOptions {
  databaseUrl: string;
  repositoryRoot: string;
  backupDir: string;
  allowReplace?: boolean;
  minimumFreeBytes?: number;
  now?: Date;
  tools?: Partial<OperationsTools>;
  runner?: ProcessRunner;
  toolConnection?: ToolConnection;
  verifyCounts?: boolean;
  /** Application-level reads require an application release compatible with the backup schema. */
  verifyApplicationReads?: boolean;
}

export interface RestoreBackupResult {
  manifest: BackupManifest;
  database: { name: string; previous: string | null };
  repositories: { restored: string[]; previousRoot: string | null };
  applicationReads: ApplicationReadSummary;
}

export interface ApplicationReadSummary {
  users: number;
  projects: number;
  stories: number;
  runs: number;
  runsWithEvidence: number;
}

const TABLES = [
  'users',
  'sessions',
  'projects',
  'project_members',
  'stories',
  'runs',
  'run_events',
  'run_transitions',
  'quality_gates',
  'run_evidence',
] as const;

const defaultTools: OperationsTools = {
  pgDump: { command: 'pg_dump' },
  pgRestore: { command: 'pg_restore' },
  git: { command: 'git' },
};

function toolsWith(overrides: Partial<OperationsTools> | undefined): OperationsTools {
  return { ...defaultTools, ...overrides };
}

export class OperationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = 'OperationError';
    this.code = code;
  }
}

export function parseDatabaseUrl(value: string): { url: URL; host: string; port: number; user: string; password: string; database: string } {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new OperationError('DATABASE_URL_INVALID', 'DATABASE_URL must be a valid PostgreSQL URL.');
  }
  if (url.protocol !== 'postgresql:') throw new OperationError('DATABASE_URL_INVALID', 'DATABASE_URL must use the postgresql:// protocol.');
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!database) throw new OperationError('DATABASE_URL_INVALID', 'DATABASE_URL must name a database.');
  return {
    url,
    host: url.hostname || '127.0.0.1',
    port: url.port ? Number(url.port) : 5432,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database,
  };
}

function databaseUrlFor(url: URL, database: string): string {
  const copy = new URL(url.toString());
  copy.pathname = `/${encodeURIComponent(database)}`;
  return copy.toString();
}

function safeDatabaseName(value: string): string {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(value))
    throw new OperationError('DATABASE_NAME_INVALID', 'The generated database name is not a safe PostgreSQL identifier.');
  return value;
}

function generatedName(prefix: string, now: Date): string {
  const suffix = now
    .toISOString()
    .replace(/[^0-9]/g, '')
    .slice(0, 14);
  return safeDatabaseName(
    `${prefix}_${suffix}`
      .slice(0, 63)
      .replace(/[^a-z0-9_]/g, '_')
      .replace(/^[^a-z]+/, ''),
  );
}

function quoteIdentifier(value: string): string {
  return `"${safeDatabaseName(value)}"`;
}

function sanitizeToolOutput(text: string, secrets: readonly string[]): string {
  let result = text;
  for (const secret of secrets) {
    if (secret) result = result.replaceAll(secret, '[redacted]');
  }
  return result.slice(0, 4_000);
}

/** Only what libpq and a local Docker client need: provider credentials never reach these children. */
function databaseEnvironment(password: string, source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: source.PATH ?? '',
    HOME: source.HOME ?? '/tmp',
    PGPASSWORD: password,
    PGCONNECT_TIMEOUT: '10',
    LANG: source.LANG ?? 'C',
    TZ: source.TZ ?? 'UTC',
  };
  for (const name of ['DOCKER_HOST', 'DOCKER_CONFIG', 'DOCKER_CONTEXT'] as const) {
    if (source[name]) env[name] = source[name];
  }
  return env;
}

function connectionArguments(connection: ReturnType<typeof parseDatabaseUrl>, toolConnection?: ToolConnection): string[] {
  const host = toolConnection?.host ?? connection.host;
  const port = toolConnection?.port ?? connection.port;
  return ['--host', host, '--port', String(port), '--username', connection.user];
}

export const defaultProcessRunner: ProcessRunner = (spec, args, options = {}) =>
  new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(spec.command, [...(spec.prefix ?? []), ...args], {
      env: options.env ?? process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 64_000) stderr += chunk.toString('utf8');
    });
    const streams: Promise<void>[] = [];
    if (options.stdinPath) streams.push(pipeline(createReadStream(options.stdinPath), child.stdin));
    else child.stdin.end();
    if (options.stdoutPath) streams.push(pipeline(child.stdout, createWriteStream(options.stdoutPath, { mode: 0o600 })));
    else {
      child.stdout.on('data', (chunk: Buffer) => {
        if (stdout.length < 1_000_000) stdout += chunk.toString('utf8');
      });
    }
    const exit = new Promise<number>((resolveExit, rejectExit) => {
      child.on('error', rejectExit);
      child.on('close', (code) => resolveExit(code ?? 1));
    });
    Promise.all([
      exit,
      ...streams.map((stream) =>
        stream.catch((error: unknown) => {
          if ((error as NodeJS.ErrnoException).code === 'EPIPE') return;
          throw error;
        }),
      ),
    ]).then(
      ([code]) => {
        if (code !== 0) {
          rejectPromise(new OperationError('COMMAND_FAILED', `${spec.command} exited with code ${code}. ${stderr.trim().slice(0, 2_000)}`));
          return;
        }
        resolvePromise({ stdout, stderr });
      },
      (error: unknown) => rejectPromise(error),
    );
  });

async function run(
  runner: ProcessRunner,
  spec: CommandSpec,
  args: readonly string[],
  options: ProcessOptions,
  secrets: readonly string[] = [],
): Promise<ProcessResult> {
  try {
    return await runner(spec, args, options);
  } catch (error) {
    if (error instanceof OperationError) {
      const message = sanitizeToolOutput(error.message, secrets);
      throw new OperationError(error.code, message.replace(/^COMMAND_FAILED: /, ''));
    }
    throw error;
  }
}

export async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

async function fileSize(path: string): Promise<number> {
  return (await stat(path)).size;
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

/** Fails before backup or agent work starts when the filesystem is nearly full. */
export async function assertDiskCapacity(path: string, requiredBytes: number): Promise<number> {
  if (!Number.isFinite(requiredBytes) || requiredBytes < 0)
    throw new OperationError('DISK_REQUIREMENT_INVALID', 'Required disk space must be a non-negative number.');
  const stats = await statfs(path);
  const free = Number(stats.bavail) * Number(stats.bsize);
  if (free < requiredBytes) {
    throw new OperationError(
      'INSUFFICIENT_DISK_SPACE',
      `${path} has ${free} free bytes but ${requiredBytes} are required. Free space or lower the configured reserve before retrying.`,
    );
  }
  return free;
}

export async function applicationVersion(): Promise<string> {
  if (process.env.ORBIT_APP_VERSION?.trim()) return process.env.ORBIT_APP_VERSION.trim();
  try {
    const parsed = JSON.parse(await readFile(new URL('../../../package.json', import.meta.url), 'utf8')) as { version?: unknown };
    if (typeof parsed.version === 'string' && parsed.version.trim()) return parsed.version.trim();
  } catch {
    /* A packaged layout may not include the root package.json. */
  }
  return '0.0.0';
}

function safeRepositoryId(id: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id) || id.includes('..')) {
    throw new OperationError('REPOSITORY_ID_INVALID', `Managed repository name ${JSON.stringify(id)} is not safe.`);
  }
  return id;
}

function safeManifestFile(file: string): string {
  if (typeof file !== 'string' || file.length === 0 || file.startsWith('/') || file.includes('\\') || file.split('/').includes('..')) {
    throw new OperationError('BACKUP_MANIFEST_INVALID', 'A manifest file path is not a safe relative path.');
  }
  return file;
}

function manifestRepository(value: unknown): BackupRepository {
  if (!value || typeof value !== 'object') throw new OperationError('BACKUP_MANIFEST_INVALID', 'A repository entry is missing.');
  const entry = value as Record<string, unknown>;
  if (typeof entry.id !== 'string' || typeof entry.file !== 'string' || typeof entry.sha256 !== 'string' || typeof entry.bytes !== 'number') {
    throw new OperationError('BACKUP_MANIFEST_INVALID', 'A repository entry has an invalid shape.');
  }
  if (entry.head !== null && typeof entry.head !== 'string') throw new OperationError('BACKUP_MANIFEST_INVALID', 'A repository head is invalid.');
  return {
    id: safeRepositoryId(entry.id),
    file: safeManifestFile(entry.file),
    sha256: entry.sha256,
    bytes: entry.bytes,
    head: entry.head as string | null,
  };
}

export function parseManifest(value: unknown): BackupManifest {
  if (!value || typeof value !== 'object') throw new OperationError('BACKUP_MANIFEST_INVALID', 'The manifest is not an object.');
  const manifest = value as Record<string, unknown>;
  if (manifest.format !== 'orbit-backup' || manifest.formatVersion !== BACKUP_FORMAT_VERSION) {
    throw new OperationError('BACKUP_FORMAT_UNSUPPORTED', `Only orbit-backup format ${BACKUP_FORMAT_VERSION} is supported.`);
  }
  if (typeof manifest.createdAt !== 'string' || Number.isNaN(Date.parse(manifest.createdAt))) {
    throw new OperationError('BACKUP_MANIFEST_INVALID', 'The manifest creation time is invalid.');
  }
  if (typeof manifest.appVersion !== 'string') throw new OperationError('BACKUP_MANIFEST_INVALID', 'The manifest application version is invalid.');
  const source = manifest.source as Record<string, unknown> | undefined;
  if (!source || !Array.isArray(source.schemaMigrations) || !source.schemaMigrations.every((name) => typeof name === 'string')) {
    throw new OperationError('BACKUP_MANIFEST_INVALID', 'The manifest migration list is invalid.');
  }
  if (source.latestMigration !== null && typeof source.latestMigration !== 'string') {
    throw new OperationError('BACKUP_MANIFEST_INVALID', 'The manifest latest migration is invalid.');
  }
  const counts = source.counts;
  if (!counts || typeof counts !== 'object' || Array.isArray(counts) || !Object.values(counts).every((count) => typeof count === 'number')) {
    throw new OperationError('BACKUP_MANIFEST_INVALID', 'The manifest row counts are invalid.');
  }
  const database = manifest.database as Record<string, unknown> | undefined;
  if (!database || typeof database.file !== 'string' || typeof database.sha256 !== 'string' || typeof database.bytes !== 'number') {
    throw new OperationError('BACKUP_MANIFEST_INVALID', 'The manifest database entry is invalid.');
  }
  if (database.format !== 'pg_dump-custom') throw new OperationError('BACKUP_MANIFEST_INVALID', 'The database dump format is unsupported.');
  if (!Array.isArray(manifest.repositories)) throw new OperationError('BACKUP_MANIFEST_INVALID', 'The manifest repositories are invalid.');
  const retention = manifest.retention as Record<string, unknown> | undefined;
  if (!retention || typeof retention.keep !== 'number' || !Number.isInteger(retention.keep) || retention.keep < 1) {
    throw new OperationError('BACKUP_MANIFEST_INVALID', 'The manifest retention is invalid.');
  }
  return {
    format: 'orbit-backup',
    formatVersion: BACKUP_FORMAT_VERSION,
    createdAt: manifest.createdAt,
    appVersion: manifest.appVersion,
    source: {
      schemaMigrations: [...(source.schemaMigrations as string[])].sort(),
      latestMigration: source.latestMigration as string | null,
      counts: counts as Record<string, number>,
    },
    database: {
      file: safeManifestFile(database.file),
      sha256: database.sha256,
      bytes: database.bytes,
      format: 'pg_dump-custom',
    },
    repositories: manifest.repositories.map(manifestRepository).sort((a, b) => a.id.localeCompare(b.id)),
    retention: { keep: retention.keep },
  };
}

export async function readManifest(backupDir: string): Promise<BackupManifest> {
  let raw: string;
  try {
    raw = await readFile(join(backupDir, 'manifest.json'), 'utf8');
  } catch {
    throw new OperationError('BACKUP_MANIFEST_MISSING', `${backupDir} is not a complete Orbit backup.`);
  }
  try {
    return parseManifest(JSON.parse(raw));
  } catch (error) {
    if (error instanceof OperationError) throw error;
    throw new OperationError('BACKUP_MANIFEST_INVALID', 'The manifest is not valid JSON.');
  }
}

async function tryGit(runner: ProcessRunner, git: CommandSpec, args: readonly string[]): Promise<string | null> {
  try {
    const result = await runner(git, args, { env: gitEnvironment() });
    return result.stdout.trim() || null;
  } catch {
    return null;
  }
}

/** Verifies every checksum and every Git bundle before a restore writes anything. */
export async function verifyBackup(backupDir: string, options: { tools?: Partial<OperationsTools>; runner?: ProcessRunner } = {}): Promise<BackupManifest> {
  const manifest = await readManifest(backupDir);
  const tools = toolsWith(options.tools);
  const runner = options.runner ?? defaultProcessRunner;
  const files = [manifest.database, ...manifest.repositories];
  for (const file of files) {
    const path = join(backupDir, file.file);
    if (!(await pathExists(path))) throw new OperationError('BACKUP_FILE_MISSING', `Backup file ${file.file} is missing.`);
    if ((await fileSize(path)) !== file.bytes) throw new OperationError('BACKUP_CHECKSUM_MISMATCH', `Backup file ${file.file} has an unexpected size.`);
    if ((await sha256File(path)) !== file.sha256) throw new OperationError('BACKUP_CHECKSUM_MISMATCH', `Backup file ${file.file} failed its SHA-256 check.`);
  }
  if (manifest.repositories.length > 0) {
    // `git bundle verify` insists on a repository even for self-contained bundles.
    const verifyRepository = await mkdtemp(join(tmpdir(), 'orbit-bundle-verify-'));
    try {
      await run(runner, tools.git, ['init', '--bare', verifyRepository], { env: gitEnvironment() });
      for (const repository of manifest.repositories) {
        await run(runner, tools.git, ['-C', verifyRepository, 'bundle', 'verify', join(backupDir, repository.file)], { env: gitEnvironment() });
      }
    } finally {
      await rm(verifyRepository, { recursive: true, force: true }).catch(() => undefined);
    }
  }
  return manifest;
}

async function readAppliedMigrations(client: Client): Promise<string[]> {
  const result = await client.query<{ name: string }>('SELECT name FROM schema_migrations ORDER BY name');
  return result.rows.map((row) => row.name);
}

async function readTableCounts(client: Client): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of TABLES) {
    const exists = await client.query<{ name: string | null }>('SELECT to_regclass($1)::text AS name', [`public.${table}`]);
    if (!exists.rows[0]?.name) continue;
    const result = await client.query<{ count: number }>(`SELECT count(*)::int AS count FROM "${table}"`);
    counts[table] = Number(result.rows[0]?.count ?? 0);
  }
  return counts;
}

async function pruneBackups(backupRoot: string, keep: number, keepPath: string): Promise<{ pruned: string[]; errors: string[] }> {
  const entries = await readdir(backupRoot, { withFileTypes: true });
  const candidates: { path: string; createdAt: string }[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('backup-')) continue;
    const path = join(backupRoot, entry.name);
    try {
      const manifest = await readManifest(path);
      candidates.push({ path, createdAt: manifest.createdAt });
    } catch {
      // An interrupted or foreign directory is never deleted automatically.
    }
  }
  candidates.sort((a, b) => (a.createdAt === b.createdAt ? b.path.localeCompare(a.path) : b.createdAt.localeCompare(a.createdAt)));
  const pruned: string[] = [];
  const errors: string[] = [];
  for (const candidate of candidates.slice(keep)) {
    if (candidate.path === keepPath) continue;
    try {
      await rm(candidate.path, { recursive: true, force: true });
      pruned.push(candidate.path);
    } catch {
      errors.push(candidate.path);
    }
  }
  return { pruned, errors };
}

export async function listBackups(backupRoot: string): Promise<BackupManifest[]> {
  const entries = await readdir(backupRoot, { withFileTypes: true }).catch(() => []);
  const manifests: BackupManifest[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('backup-')) continue;
    try {
      manifests.push(await readManifest(join(backupRoot, entry.name)));
    } catch {
      /* Ignore incomplete directories. */
    }
  }
  return manifests.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Creates a consistent backup: a PostgreSQL dump from an exported snapshot,
 * then Git bundles, checksums and the manifest. The backup is promoted with an
 * atomic rename only after every step succeeded, so an interrupted run cannot
 * overwrite or masquerade as the last known-good backup.
 */
export async function createBackup(options: CreateBackupOptions): Promise<CreateBackupResult> {
  const connection = parseDatabaseUrl(options.databaseUrl);
  const tools = toolsWith(options.tools);
  const runner = options.runner ?? defaultProcessRunner;
  const now = options.now ?? new Date();
  const keep = options.keep ?? DEFAULT_BACKUP_KEEP;
  if (!Number.isInteger(keep) || keep < 1) throw new OperationError('BACKUP_RETENTION_INVALID', 'Retention must keep at least one backup.');
  const repositoryRoot = resolve(options.repositoryRoot);
  if (!(await pathExists(repositoryRoot))) throw new OperationError('REPOSITORY_ROOT_MISSING', `${repositoryRoot} does not exist.`);
  const backupRoot = resolve(options.backupRoot);
  await mkdir(backupRoot, { recursive: true, mode: 0o700 });
  await assertDiskCapacity(backupRoot, options.minimumFreeBytes ?? DEFAULT_MINIMUM_FREE_BYTES);

  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const temporary = join(backupRoot, `.partial-${stamp}-${process.pid}-${randomBytes(3).toString('hex')}`);
  await mkdir(temporary, { recursive: false, mode: 0o700 });
  const secrets = [connection.password, encodeURIComponent(connection.password)].filter(Boolean);
  try {
    const dumpPath = join(temporary, 'database.dump');
    const client = new Client({ connectionString: options.databaseUrl });
    await client.connect();
    let applied: string[];
    let counts: Record<string, number>;
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      applied = await readAppliedMigrations(client);
      counts = await readTableCounts(client);
      const snapshotRows = options.useSnapshot === false ? [] : (await client.query<{ snapshot: string }>('SELECT pg_export_snapshot() AS snapshot')).rows;
      const snapshot = snapshotRows[0]?.snapshot;
      const dumpArgs = [
        ...connectionArguments(connection, options.toolConnection),
        '--dbname',
        connection.database,
        '--format=custom',
        '--no-owner',
        '--no-privileges',
        ...(snapshot ? [`--snapshot=${snapshot}`] : []),
      ];
      await run(runner, tools.pgDump, dumpArgs, { stdoutPath: dumpPath, env: databaseEnvironment(connection.password) }, secrets);
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      await client.end().catch(() => undefined);
    }
    if ((await fileSize(dumpPath)) === 0) throw new OperationError('BACKUP_DATABASE_EMPTY', 'pg_dump produced an empty dump.');
    const database: BackupFile = {
      file: 'database.dump',
      sha256: await sha256File(dumpPath),
      bytes: await fileSize(dumpPath),
      format: 'pg_dump-custom',
    };

    const repositories: BackupRepository[] = [];
    const entries = (await readdir(repositoryRoot, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && entry.name.endsWith('.git'))
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const id = safeRepositoryId(entry.name.slice(0, -'.git'.length));
      const repositoryPath = join(repositoryRoot, entry.name);
      const file = `repositories/${id}.bundle`;
      await mkdir(dirname(join(temporary, file)), { recursive: true, mode: 0o700 });
      const bundlePath = join(temporary, file);
      await run(runner, tools.git, ['--git-dir', repositoryPath, 'bundle', 'create', bundlePath, '--all'], { env: gitEnvironment() });
      await run(runner, tools.git, ['-C', repositoryPath, 'bundle', 'verify', bundlePath], { env: gitEnvironment() });
      const head = await tryGit(runner, tools.git, ['--git-dir', repositoryPath, 'rev-parse', '--verify', 'refs/heads/main']);
      repositories.push({ id, file, sha256: await sha256File(bundlePath), bytes: await fileSize(bundlePath), head });
    }

    const manifest: BackupManifest = {
      format: 'orbit-backup',
      formatVersion: BACKUP_FORMAT_VERSION,
      createdAt: now.toISOString(),
      appVersion: await applicationVersion(),
      source: { schemaMigrations: [...applied].sort(), latestMigration: [...applied].sort().at(-1) ?? null, counts },
      database,
      repositories,
      retention: { keep },
    };
    const manifestTemporary = join(temporary, 'manifest.json.tmp');
    await writeFile(manifestTemporary, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
    await rename(manifestTemporary, join(temporary, 'manifest.json'));

    const label = options.label ? `-${options.label.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40)}` : '';
    const finalPath = join(backupRoot, `backup-${stamp}${label}-${randomBytes(3).toString('hex')}`);
    await rename(temporary, finalPath);
    const prune = await pruneBackups(backupRoot, keep, finalPath);
    return { path: finalPath, manifest, pruned: prune.pruned };
  } catch (error) {
    await rm(temporary, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

async function verifyApplicationReads(databaseUrl: string): Promise<ApplicationReadSummary> {
  const store = new OrbitStore(databaseUrl);
  try {
    const summary: ApplicationReadSummary = { users: 0, projects: 0, stories: 0, runs: 0, runsWithEvidence: 0 };
    const users = await store.pool.query<{ id: string }>('SELECT id FROM users ORDER BY created_at, id');
    summary.users = users.rowCount ?? 0;
    for (const user of users.rows) {
      const projects = await store.listProjects(user.id);
      summary.projects += projects.length;
      for (const project of projects) {
        if (!(await store.getProject(project.id, user.id)))
          throw new OperationError('RESTORE_READ_FAILED', `Project ${project.id} could not be read back through the store.`);
        const stories = await store.listStories(project.id);
        summary.stories += stories.length;
        for (const story of stories) {
          if (!(await store.getStory(story.id, user.id)))
            throw new OperationError('RESTORE_READ_FAILED', `Story ${story.id} could not be read back through the store.`);
        }
        for (const run of await store.listRuns(project.id)) {
          summary.runs += 1;
          if (!(await store.getRun(run.id, user.id)))
            throw new OperationError('RESTORE_READ_FAILED', `Run ${run.id} could not be read back through the store.`);
          if ((await store.getEvidence(run.id))?.run.id === run.id) summary.runsWithEvidence += 1;
        }
      }
    }
    return summary;
  } finally {
    await store.close();
  }
}

async function verifyStagedDatabase(
  stagingUrl: string,
  manifest: BackupManifest,
  repositoryRoot: string,
  verifyCounts: boolean,
  applicationReads: boolean,
): Promise<ApplicationReadSummary> {
  const client = new Client({ connectionString: stagingUrl });
  await client.connect();
  try {
    const applied = await readAppliedMigrations(client);
    if (JSON.stringify(applied) !== JSON.stringify(manifest.source.schemaMigrations)) {
      throw new OperationError('RESTORE_SCHEMA_MISMATCH', 'The restored migration list does not match the backup manifest.');
    }
    if (verifyCounts) {
      const counts = await readTableCounts(client);
      for (const [table, expected] of Object.entries(manifest.source.counts)) {
        if ((counts[table] ?? 0) !== expected) {
          throw new OperationError('RESTORE_COUNT_MISMATCH', `Table ${table} restored ${counts[table] ?? 0} rows but the snapshot had ${expected}.`);
        }
      }
    }
    const projects = await client.query<{ id: string }>('SELECT id FROM projects ORDER BY id');
    for (const project of projects.rows) {
      await client.query('UPDATE projects SET repository_path = $1 WHERE id = $2', [managedRepositoryPath(repositoryRoot, project.id), project.id]);
    }
  } finally {
    await client.end().catch(() => undefined);
  }
  return applicationReads ? verifyApplicationReads(stagingUrl) : { users: 0, projects: 0, stories: 0, runs: 0, runsWithEvidence: 0 };
}

async function stageRepositories(
  backupDir: string,
  manifest: BackupManifest,
  repositoryRoot: string,
  tools: OperationsTools,
  runner: ProcessRunner,
  now: Date,
): Promise<string> {
  await mkdir(repositoryRoot, { recursive: true });
  // Staging and rollback directories live on the same filesystem as the
  // repositories so the final swap is an atomic rename (not a cross-device copy).
  const staging = await mkdtemp(join(repositoryRoot, `.orbit-restore-${now.getTime()}-`));
  try {
    for (const repository of manifest.repositories) {
      const target = join(staging, `${repository.id}.git`);
      await run(runner, tools.git, ['clone', '--bare', join(backupDir, repository.file), target], { env: gitEnvironment() });
      await run(runner, tools.git, ['--git-dir', target, 'fsck', '--strict', '--no-progress'], { env: gitEnvironment() });
      const head = await tryGit(runner, tools.git, ['--git-dir', target, 'rev-parse', '--verify', 'refs/heads/main']);
      if (head !== repository.head) {
        throw new OperationError(
          'RESTORE_GIT_MISMATCH',
          `Repository ${repository.id} restored head ${head ?? 'none'} but the manifest recorded ${repository.head ?? 'none'}.`,
        );
      }
    }
    return staging;
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}

interface RepositorySwap {
  restored: string[];
  previousRoot: string | null;
  rollback(): Promise<void>;
}

async function swapRepositories(stagedRoot: string, manifest: BackupManifest, repositoryRoot: string, now: Date): Promise<RepositorySwap> {
  await mkdir(repositoryRoot, { recursive: true });
  const previousRoot = join(repositoryRoot, `.orbit-rollback-${now.getTime()}-${randomBytes(2).toString('hex')}`);
  const moved: { destination: string; previous: string | null }[] = [];
  const restored: string[] = [];
  let hasPrevious = false;
  try {
    for (const repository of manifest.repositories) {
      const destination = join(repositoryRoot, `${repository.id}.git`);
      const staged = join(stagedRoot, `${repository.id}.git`);
      let previous: string | null = null;
      if (await pathExists(destination)) {
        await mkdir(previousRoot, { recursive: true, mode: 0o700 });
        previous = join(previousRoot, `${repository.id}.git`);
        await rename(destination, previous);
        hasPrevious = true;
      }
      try {
        await rename(staged, destination);
      } catch (error) {
        if (previous) await rename(previous, destination).catch(() => undefined);
        throw error;
      }
      moved.push({ destination, previous });
      restored.push(destination);
    }
  } catch (error) {
    for (const entry of moved.reverse()) {
      await rm(entry.destination, { recursive: true, force: true }).catch(() => undefined);
      if (entry.previous) await rename(entry.previous, entry.destination).catch(() => undefined);
    }
    throw error;
  }
  await rm(stagedRoot, { recursive: true, force: true }).catch(() => undefined);
  return {
    restored,
    previousRoot: hasPrevious ? previousRoot : null,
    async rollback() {
      for (const entry of [...moved].reverse()) {
        await rm(entry.destination, { recursive: true, force: true }).catch(() => undefined);
        if (entry.previous) await rename(entry.previous, entry.destination).catch(() => undefined);
      }
    },
  };
}

interface DatabaseSwap {
  name: string;
  previous: string | null;
  rollback(): Promise<void>;
}

async function userTableCount(databaseUrl: string, database: string): Promise<number> {
  const client = new Client({ connectionString: databaseUrlFor(new URL(databaseUrl), database) });
  await client.connect();
  try {
    const result = await client.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'",
    );
    return Number(result.rows[0]?.count ?? 0);
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function terminateConnections(client: Client, database: string): Promise<void> {
  await client.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()', [database]);
}

async function databaseExists(client: Client, database: string): Promise<boolean> {
  const result = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [database]);
  return (result.rowCount ?? 0) > 0;
}

async function dropDatabase(client: Client, database: string): Promise<void> {
  if (!(await databaseExists(client, database))) return;
  await terminateConnections(client, database);
  await client.query(`DROP DATABASE IF EXISTS ${quoteIdentifier(database)}`);
}

async function swapDatabase(options: {
  databaseUrl: string;
  target: string;
  staging: string;
  allowReplace: boolean;
  maintenance: Client;
  now: Date;
}): Promise<DatabaseSwap> {
  const { maintenance, target, staging } = options;
  const exists = await databaseExists(maintenance, target);
  if (exists && !options.allowReplace) {
    const tables = await userTableCount(options.databaseUrl, target);
    if (tables > 0) {
      throw new OperationError(
        'RESTORE_TARGET_NOT_EMPTY',
        `Database ${target} already has ${tables} tables. Restore into a fresh host, or pass --replace after stopping the application.`,
      );
    }
  }
  if (!exists) {
    await maintenance.query(`ALTER DATABASE ${quoteIdentifier(staging)} RENAME TO ${quoteIdentifier(target)}`);
    return {
      name: target,
      previous: null,
      async rollback() {
        await terminateConnections(maintenance, target);
        await dropDatabase(maintenance, target);
      },
    };
  }
  if (!options.allowReplace) {
    await terminateConnections(maintenance, target);
    await maintenance.query(`DROP DATABASE ${quoteIdentifier(target)}`);
    await maintenance.query(`ALTER DATABASE ${quoteIdentifier(staging)} RENAME TO ${quoteIdentifier(target)}`);
    return {
      name: target,
      previous: null,
      async rollback() {
        await terminateConnections(maintenance, target);
        await dropDatabase(maintenance, target);
      },
    };
  }
  const previous = generatedName(`${target}_previous`, options.now);
  await terminateConnections(maintenance, target);
  await maintenance.query(`ALTER DATABASE ${quoteIdentifier(target)} RENAME TO ${quoteIdentifier(previous)}`);
  try {
    await maintenance.query(`ALTER DATABASE ${quoteIdentifier(staging)} RENAME TO ${quoteIdentifier(target)}`);
  } catch (error) {
    await maintenance.query(`ALTER DATABASE ${quoteIdentifier(previous)} RENAME TO ${quoteIdentifier(target)}`).catch(() => undefined);
    throw error;
  }
  return {
    name: target,
    previous,
    async rollback() {
      await terminateConnections(maintenance, target);
      const failed = generatedName(`${target}_failed`, new Date());
      await maintenance.query(`ALTER DATABASE ${quoteIdentifier(target)} RENAME TO ${quoteIdentifier(failed)}`);
      await maintenance.query(`ALTER DATABASE ${quoteIdentifier(previous)} RENAME TO ${quoteIdentifier(target)}`);
      await dropDatabase(maintenance, failed).catch(() => undefined);
    },
  };
}

/**
 * Restores a verified backup. The dump is restored into a staging database and
 * checked with application reads before anything is swapped; Git bundles are
 * cloned and fsck'd in a staging directory first. An interrupted restore leaves
 * the previous database and repositories in place (or in an explicit
 * `.orbit-rollback-*` directory) instead of overwriting them.
 */
export async function restoreBackup(options: RestoreBackupOptions): Promise<RestoreBackupResult> {
  const connection = parseDatabaseUrl(options.databaseUrl);
  const tools = toolsWith(options.tools);
  const runner = options.runner ?? defaultProcessRunner;
  const now = options.now ?? new Date();
  const backupDir = resolve(options.backupDir);
  const repositoryRoot = resolve(options.repositoryRoot);
  const manifest = await verifyBackup(backupDir, { tools, runner });
  const available = await availableMigrations();
  const compatibility: SchemaCompatibility = compareSchemas(manifest.source.schemaMigrations, available);
  if (compatibility.status === 'incompatible') {
    throw new OperationError(
      'RESTORE_SCHEMA_INCOMPATIBLE',
      `The backup has migrations this application does not know (${compatibility.unknown.join(', ')}). Use the application release that produced the backup.`,
    );
  }
  await mkdir(repositoryRoot, { recursive: true });
  await assertDiskCapacity(repositoryRoot, options.minimumFreeBytes ?? DEFAULT_MINIMUM_FREE_BYTES);

  const maintenanceUrl = databaseUrlFor(connection.url, 'postgres');
  const maintenance = new Client({ connectionString: maintenanceUrl });
  await maintenance.connect();
  const staging = generatedName(`${connection.database}_restore`, now);
  const stagingUrl = databaseUrlFor(connection.url, staging);
  let stagedRepositories: string | null = null;
  try {
    await dropDatabase(maintenance, staging);
    await maintenance.query(`CREATE DATABASE ${quoteIdentifier(staging)}`);
    const secrets = [connection.password, encodeURIComponent(connection.password)].filter(Boolean);
    await run(
      runner,
      tools.pgRestore,
      [...connectionArguments(connection, options.toolConnection), '--dbname', staging, '--no-owner', '--no-privileges', '--exit-on-error'],
      { stdinPath: join(backupDir, manifest.database.file), env: databaseEnvironment(connection.password) },
      secrets,
    );
    const applicationReads = await verifyStagedDatabase(
      stagingUrl,
      manifest,
      repositoryRoot,
      options.verifyCounts ?? true,
      options.verifyApplicationReads ?? true,
    );
    stagedRepositories = await stageRepositories(backupDir, manifest, repositoryRoot, tools, runner, now);
    const repositories = await swapRepositories(stagedRepositories, manifest, repositoryRoot, now);
    stagedRepositories = null;
    let database: DatabaseSwap;
    try {
      database = await swapDatabase({
        databaseUrl: options.databaseUrl,
        target: connection.database,
        staging,
        allowReplace: options.allowReplace ?? false,
        maintenance,
        now,
      });
    } catch (error) {
      await repositories.rollback();
      throw error;
    }
    try {
      if (options.verifyApplicationReads ?? true) await verifyApplicationReads(options.databaseUrl);
    } catch (error) {
      await database.rollback().catch(() => undefined);
      await repositories.rollback().catch(() => undefined);
      throw error;
    }
    return {
      manifest,
      database: { name: database.name, previous: database.previous },
      repositories: { restored: repositories.restored, previousRoot: repositories.previousRoot },
      applicationReads,
    };
  } catch (error) {
    if (stagedRepositories) await rm(stagedRepositories, { recursive: true, force: true }).catch(() => undefined);
    await dropDatabase(maintenance, staging).catch(() => undefined);
    throw error;
  } finally {
    await maintenance.end().catch(() => undefined);
  }
}

export interface UpgradeResult {
  backup: CreateBackupResult;
  compatibility: SchemaCompatibility;
  appliedMigrations: string[];
}

/** Takes a pre-upgrade backup, then applies the versioned migrations. */
export async function upgradeDatabase(options: {
  databaseUrl: string;
  repositoryRoot: string;
  backupRoot: string;
  keep?: number;
  minimumFreeBytes?: number;
  tools?: Partial<OperationsTools>;
  runner?: ProcessRunner;
  toolConnection?: ToolConnection;
  now?: Date;
}): Promise<UpgradeResult> {
  const backup = await createBackup({ ...options, label: 'pre-upgrade' });
  const store = new OrbitStore(options.databaseUrl);
  try {
    await store.migrate();
  } finally {
    await store.close();
  }
  const client = new Client({ connectionString: options.databaseUrl });
  await client.connect();
  try {
    const applied = await readAppliedMigrations(client);
    const available = await availableMigrations();
    const compatibility = assertSchemaCompatible(applied, available);
    if (compatibility.status !== 'compatible') throw new OperationError('UPGRADE_INCOMPLETE', 'The database still has pending migrations after the upgrade.');
    await verifyApplicationReads(options.databaseUrl);
    return { backup, compatibility, appliedMigrations: applied };
  } finally {
    await client.end().catch(() => undefined);
  }
}

export interface RollbackResult {
  safetyBackup: CreateBackupResult;
  restore: RestoreBackupResult;
}

/**
 * Rolls back to a pre-upgrade backup. It first takes a safety backup of the
 * current state, refuses a backup with unknown migrations, and restores with
 * replacement only after the staging verification passed.
 */
export async function rollbackDatabase(options: {
  databaseUrl: string;
  repositoryRoot: string;
  backupRoot: string;
  backupDir: string;
  keep?: number;
  minimumFreeBytes?: number;
  tools?: Partial<OperationsTools>;
  runner?: ProcessRunner;
  toolConnection?: ToolConnection;
  now?: Date;
}): Promise<RollbackResult> {
  const current = new Client({ connectionString: options.databaseUrl });
  await current.connect();
  let applied: string[];
  try {
    applied = await readAppliedMigrations(current);
  } finally {
    await current.end().catch(() => undefined);
  }
  const available = await availableMigrations();
  assertSchemaCompatible(applied, available);
  const manifest = await readManifest(resolve(options.backupDir));
  const compatibility = compareSchemas(manifest.source.schemaMigrations, available);
  if (compatibility.status === 'incompatible') {
    throw new OperationError(
      'ROLLBACK_SCHEMA_INCOMPATIBLE',
      `The target backup has migrations this application does not know (${compatibility.unknown.join(', ')}); refusing to apply an incompatible schema.`,
    );
  }
  const safetyBackup = await createBackup({
    databaseUrl: options.databaseUrl,
    repositoryRoot: options.repositoryRoot,
    backupRoot: options.backupRoot,
    ...(options.keep !== undefined ? { keep: options.keep } : {}),
    ...(options.minimumFreeBytes !== undefined ? { minimumFreeBytes: options.minimumFreeBytes } : {}),
    ...(options.tools !== undefined ? { tools: options.tools } : {}),
    ...(options.runner !== undefined ? { runner: options.runner } : {}),
    ...(options.toolConnection !== undefined ? { toolConnection: options.toolConnection } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
    label: 'pre-rollback',
  });
  const restore = await restoreBackup({
    databaseUrl: options.databaseUrl,
    repositoryRoot: options.repositoryRoot,
    backupDir: options.backupDir,
    allowReplace: true,
    ...(options.minimumFreeBytes !== undefined ? { minimumFreeBytes: options.minimumFreeBytes } : {}),
    ...(options.tools !== undefined ? { tools: options.tools } : {}),
    ...(options.runner !== undefined ? { runner: options.runner } : {}),
    ...(options.toolConnection !== undefined ? { toolConnection: options.toolConnection } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
    // The matching older release verifies the restored schema; this release may not read it.
    verifyApplicationReads: false,
  });
  return { safetyBackup, restore };
}
