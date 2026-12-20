import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { assertDiskCapacity, parseDatabaseUrl, parseManifest } from '../../packages/database/src/operations';
import { assertSchemaCompatible, compareSchemas } from '../../packages/database/src/schema';

const validManifest = {
  format: 'orbit-backup',
  formatVersion: 1,
  createdAt: '2026-01-02T03:04:05.000Z',
  appVersion: '0.1.0',
  source: { schemaMigrations: ['001_initial.sql'], latestMigration: '001_initial.sql', counts: { users: 1 } },
  database: { file: 'database.dump', sha256: 'a'.repeat(64), bytes: 10, format: 'pg_dump-custom' },
  repositories: [
    {
      id: '11111111-1111-1111-1111-111111111111',
      file: 'repositories/11111111-1111-1111-1111-111111111111.bundle',
      sha256: 'b'.repeat(64),
      bytes: 10,
      head: null,
    },
  ],
  retention: { keep: 7 },
};

describe('schema compatibility', () => {
  it('distinguishes an equal, older and newer database schema', () => {
    expect(compareSchemas(['001', '002'], ['001', '002'])).toEqual({ status: 'compatible', pending: [], unknown: [] });
    expect(compareSchemas(['001'], ['001', '002'])).toEqual({ status: 'upgrade-required', pending: ['002'], unknown: [] });
    expect(compareSchemas(['001', '002'], ['001'])).toEqual({ status: 'incompatible', pending: [], unknown: ['002'] });
  });

  it('refuses an older application against a newer schema with an actionable message', () => {
    expect(() => assertSchemaCompatible(['001', '002'], ['001'])).toThrow(/DATABASE_SCHEMA_INCOMPATIBLE.*002.*older application/);
    expect(assertSchemaCompatible(['001'], ['001', '002'])).toMatchObject({ status: 'upgrade-required', pending: ['002'] });
  });
});

describe('backup safety helpers', () => {
  let directory: string;
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'orbit-operations-unit-'));
  });
  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('checks free disk space before writing', async () => {
    await expect(assertDiskCapacity(directory, 0)).resolves.toBeGreaterThan(0);
    await expect(assertDiskCapacity(directory, Number.MAX_SAFE_INTEGER)).rejects.toThrow(/INSUFFICIENT_DISK_SPACE/);
  });

  it('parses a database URL without exposing it in validation errors', () => {
    expect(parseDatabaseUrl('postgresql://orbit:secret@db:5433/orbit')).toMatchObject({ host: 'db', port: 5433, user: 'orbit', database: 'orbit' });
    expect(() => parseDatabaseUrl('http://orbit:secret@db/orbit')).toThrow(/DATABASE_URL_INVALID/);
    expect(() => parseDatabaseUrl('http://orbit:secret@db/orbit')).not.toThrow(/secret/);
  });

  it('rejects malformed or path-traversing manifests', () => {
    expect(parseManifest(validManifest).database.file).toBe('database.dump');
    expect(() => parseManifest({ ...validManifest, formatVersion: 99 })).toThrow(/BACKUP_FORMAT_UNSUPPORTED/);
    expect(() => parseManifest({ ...validManifest, database: { ...validManifest.database, file: '../database.dump' } })).toThrow(/BACKUP_MANIFEST_INVALID/);
  });
});
