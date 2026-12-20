import {
  createBackup,
  parseDatabaseUrl,
  restoreBackup,
  rollbackDatabase,
  upgradeDatabase,
  verifyBackup,
  type OperationsTools,
  type ToolConnection,
} from './operations.ts';

/**
 * Operator entrypoint. It prints a summary with paths, counts and migration
 * names only: never a database URL, password, session cookie or dump content.
 */

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function flag(name: string): boolean {
  return process.argv.includes(name);
}

function numberArgument(name: string): number | undefined {
  const value = argument(name);
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`${name} must be a non-negative number.`);
  return parsed;
}

function toolConnection(): ToolConnection | undefined {
  const host = process.env.ORBIT_PG_TOOL_HOST?.trim();
  const port = process.env.ORBIT_PG_TOOL_PORT?.trim();
  if (!host && !port) return undefined;
  return { host: host || '127.0.0.1', port: port ? Number(port) : 5432 };
}

function commandPrefix(value: string | undefined): string[] | undefined {
  return value?.trim() ? value.trim().split(/\s+/) : undefined;
}

function tools(): Partial<OperationsTools> | undefined {
  const pgDump = commandPrefix(process.env.ORBIT_PG_DUMP);
  const pgRestore = commandPrefix(process.env.ORBIT_PG_RESTORE);
  const git = commandPrefix(process.env.ORBIT_GIT);
  if (!pgDump && !pgRestore && !git) return undefined;
  const result: Partial<OperationsTools> = {};
  if (pgDump) result.pgDump = { command: pgDump[0]!, prefix: pgDump.slice(1) };
  if (pgRestore) result.pgRestore = { command: pgRestore[0]!, prefix: pgRestore.slice(1) };
  if (git) result.git = { command: git[0]!, prefix: git.slice(1) };
  return result;
}

function common() {
  const connection = toolConnection();
  const configuredTools = tools();
  const minimumFreeBytes = numberArgument('--min-free-bytes');
  return {
    databaseUrl: required('DATABASE_URL'),
    repositoryRoot: required('ORBIT_REPOSITORY_ROOT'),
    backupRoot: required('ORBIT_BACKUP_ROOT'),
    ...(connection ? { toolConnection: connection } : {}),
    ...(configuredTools ? { tools: configuredTools } : {}),
    ...(minimumFreeBytes !== undefined ? { minimumFreeBytes } : {}),
  };
}

function safeError(error: unknown): string {
  let message = error instanceof Error ? error.message : String(error);
  try {
    const password = parseDatabaseUrl(process.env.DATABASE_URL ?? '').password;
    if (password) message = message.replaceAll(password, '[redacted]').replaceAll(encodeURIComponent(password), '[redacted]');
  } catch {
    /* An invalid or absent URL has no secret to redact. */
  }
  const url = process.env.DATABASE_URL;
  if (url) message = message.replaceAll(url, '[redacted]');
  return message;
}

async function main(): Promise<void> {
  const [subcommand] = process.argv.slice(2);
  const keep = numberArgument('--keep');
  if (subcommand === 'backup') {
    const options = common();
    const label = argument('--label');
    const result = await createBackup({ ...options, ...(keep !== undefined ? { keep } : {}), ...(label ? { label } : {}) });
    console.log(
      JSON.stringify({
        backup: result.path,
        createdAt: result.manifest.createdAt,
        schema: result.manifest.source.schemaMigrations,
        counts: result.manifest.source.counts,
        repositories: result.manifest.repositories.length,
        pruned: result.pruned.length,
      }),
    );
    return;
  }
  if (subcommand === 'verify') {
    const backupDir = argument('--backup');
    if (!backupDir) throw new Error('--backup <directory> is required.');
    const configuredTools = tools();
    const manifest = await verifyBackup(backupDir, configuredTools ? { tools: configuredTools } : {});
    console.log(
      JSON.stringify({
        verified: backupDir,
        createdAt: manifest.createdAt,
        schema: manifest.source.schemaMigrations,
        repositories: manifest.repositories.length,
      }),
    );
    return;
  }
  if (subcommand === 'restore') {
    const backupDir = argument('--backup');
    if (!backupDir) throw new Error('--backup <directory> is required.');
    const options = common();
    const result = await restoreBackup({ ...options, backupDir, allowReplace: flag('--replace') });
    console.log(
      JSON.stringify({
        restored: backupDir,
        database: result.database,
        repositories: result.repositories.restored.length,
        applicationReads: result.applicationReads,
      }),
    );
    return;
  }
  if (subcommand === 'upgrade') {
    const options = common();
    const result = await upgradeDatabase({ ...options, ...(keep !== undefined ? { keep } : {}) });
    console.log(JSON.stringify({ preUpgradeBackup: result.backup.path, schema: result.appliedMigrations, compatibility: result.compatibility.status }));
    return;
  }
  if (subcommand === 'rollback') {
    const backupDir = argument('--backup');
    if (!backupDir) throw new Error('--backup <directory> is required.');
    if (!flag('--confirm')) throw new Error('Rollback replaces the current database and repositories. Re-run with --confirm after stopping the application.');
    const options = common();
    const result = await rollbackDatabase({ ...options, backupDir, ...(keep !== undefined ? { keep } : {}) });
    console.log(
      JSON.stringify({
        safetyBackup: result.safetyBackup.path,
        restored: backupDir,
        database: result.restore.database,
        repositories: result.restore.repositories.restored.length,
      }),
    );
    return;
  }
  throw new Error('Usage: operations-cli.ts <backup|verify|restore|upgrade|rollback> [--backup <dir>] [--replace] [--confirm] [--keep <n>]');
}

try {
  await main();
} catch (error) {
  console.error(`operations failed: ${safeError(error)}`);
  process.exitCode = 1;
}
