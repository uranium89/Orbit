import { readdir } from 'node:fs/promises';

/** The migrations shipped with this application build, in apply order. */
export async function availableMigrations(): Promise<string[]> {
  const directory = new URL('../migrations/', import.meta.url);
  return (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort();
}

export interface SchemaCompatibility {
  /** compatible: same set; upgrade-required: the database is older; incompatible: the database is newer. */
  status: 'compatible' | 'upgrade-required' | 'incompatible';
  /** Migrations this application has but the database has not applied yet. */
  pending: string[];
  /** Migrations the database has applied but this application does not know. */
  unknown: string[];
}

/**
 * Compares the migrations recorded in a database with the ones shipped by this
 * build. A database with unknown migrations is newer than the application: an
 * older application must never silently run against it after a rollback.
 */
export function compareSchemas(applied: readonly string[], available: readonly string[]): SchemaCompatibility {
  const availableSet = new Set(available);
  const appliedSet = new Set(applied);
  const unknown = [...appliedSet].filter((name) => !availableSet.has(name)).sort();
  const pending = [...availableSet].filter((name) => !appliedSet.has(name)).sort();
  const status = unknown.length > 0 ? 'incompatible' : pending.length > 0 ? 'upgrade-required' : 'compatible';
  return { status, pending, unknown };
}

/** Fail-closed check used by migrations and by restore/rollback planning. */
export function assertSchemaCompatible(applied: readonly string[], available: readonly string[]): SchemaCompatibility {
  const compatibility = compareSchemas(applied, available);
  if (compatibility.status === 'incompatible') {
    throw new Error(
      `DATABASE_SCHEMA_INCOMPATIBLE: the database has migrations this application does not know (${compatibility.unknown.join(', ')}). ` +
        'Restore the matching backup or upgrade the application; an older application must never run against a newer schema.',
    );
  }
  return compatibility;
}
