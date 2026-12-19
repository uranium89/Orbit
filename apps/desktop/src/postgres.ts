import { access } from 'node:fs/promises';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

/**
 * Thin wrapper around embedded-postgres. The packaged app ships the
 * PostgreSQL binaries with its own dependencies, so no Docker, system
 * PostgreSQL or Compose stack is needed. The cluster listens on loopback only.
 */
export interface PostgresOptions {
  dataDir: string;
  port: number;
  user: string;
  password: string;
  database: string;
  onLog?: (message: string) => void;
}

export interface PostgresController {
  initialise(): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
  createDatabase(name: string): Promise<void>;
}

async function clusterExists(dataDir: string): Promise<boolean> {
  try {
    await access(join(dataDir, 'PG_VERSION'));
    return true;
  } catch {
    return false;
  }
}

export function createEmbeddedPostgres(options: PostgresOptions): PostgresController {
  const log = options.onLog ?? (() => undefined);
  const postgres = new EmbeddedPostgres({
    databaseDir: options.dataDir,
    port: options.port,
    user: options.user,
    password: options.password,
    persistent: true,
    authMethod: 'scram-sha-256',
    // Electron's environment may not expose a locale; the library falls back to C.
    onLog: (message) => log(message.trimEnd()),
    onError: (error) => log(error instanceof Error ? error.message : String(error)),
  });

  return {
    async initialise() {
      if (await clusterExists(options.dataDir)) return;
      await postgres.initialise();
    },
    async start() {
      await postgres.start();
    },
    async stop() {
      await postgres.stop().catch(() => undefined);
    },
    async createDatabase(name: string) {
      const client = postgres.getPgClient('postgres');
      try {
        await client.connect();
        const existing = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
        if (existing.rowCount === 0) await client.query(`CREATE DATABASE "${name.replaceAll('"', '""')}"`);
      } finally {
        await client.end().catch(() => undefined);
      }
    },
  };
}
