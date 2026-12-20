import { resolve } from 'node:path';

import { secretValuesFromEnvironment } from '@orbit/core';

import { collectOperationalStatus, configSummaryFromEnvironment, writeSupportBundle, type OperationalOptions } from './observability.ts';
import { OrbitStore } from './store.ts';

/**
 * Operator entrypoint for observability. It prints queue/worker/run counts,
 * disk readings and alert codes. The support bundle additionally contains
 * redacted failure messages, never credentials or repository contents.
 */

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function diskPaths(): string[] {
  return [process.env.ORBIT_REPOSITORY_ROOT, process.env.ORBIT_BACKUP_ROOT, process.env.ORBIT_SUPPORT_DIR, ...(process.env.ORBIT_DISK_PATHS ?? '').split(',')]
    .map((entry) => entry?.trim())
    .filter((entry): entry is string => Boolean(entry));
}

function options(): OperationalOptions {
  return {
    diskPaths: diskPaths(),
    ...(process.env.ORBIT_REPOSITORY_ROOT ? { repositoryRoot: process.env.ORBIT_REPOSITORY_ROOT } : {}),
    ...(process.env.ORBIT_BACKUP_ROOT ? { backupRoot: process.env.ORBIT_BACKUP_ROOT } : {}),
    config: configSummaryFromEnvironment(),
    secrets: secretValuesFromEnvironment(),
  };
}

function safeError(error: unknown): string {
  let text = error instanceof Error ? error.message : String(error);
  for (const secret of secretValuesFromEnvironment()) text = text.replaceAll(secret, '[REDACTED]');
  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl) text = text.replaceAll(databaseUrl, '[REDACTED]');
  return text;
}

async function main(): Promise<void> {
  const [subcommand] = process.argv.slice(2);
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) throw new Error('DATABASE_URL is required.');
  const store = new OrbitStore(databaseUrl);
  try {
    if (subcommand === 'status') {
      const status = await collectOperationalStatus(store, options());
      console.log(JSON.stringify(status, null, 2));
      return;
    }
    if (subcommand === 'alerts') {
      const status = await collectOperationalStatus(store, options());
      console.log(JSON.stringify({ generatedAt: status.generatedAt, alerts: status.alerts }, null, 2));
      if (status.alerts.some((alert) => alert.severity === 'critical')) process.exitCode = 2;
      else if (status.alerts.length > 0) process.exitCode = 1;
      return;
    }
    if (subcommand === 'support-bundle') {
      const outputDir = argument('--output') ?? process.env.ORBIT_SUPPORT_DIR ?? resolve(process.cwd(), 'orbit-support');
      const result = await writeSupportBundle(store, { ...options(), outputDir });
      console.log(
        JSON.stringify({
          bundle: result.path,
          generatedAt: result.bundle.generatedAt,
          databaseReachable: result.bundle.database.reachable,
          queue: result.bundle.queue.counts,
          expiredLeases: result.bundle.queue.expiredLeases,
          recentFailureCount: result.bundle.queue.recentFailureCount,
          repositories: result.bundle.repositories.count,
          backups: result.bundle.backups.count,
        }),
      );
      return;
    }
    throw new Error('Usage: observability-cli.ts <status|alerts|support-bundle> [--output <directory>]');
  } finally {
    await store.close();
  }
}

try {
  await main();
} catch (error) {
  console.error(`observability failed: ${safeError(error)}`);
  process.exitCode = 1;
}
