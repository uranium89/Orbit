import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { z } from 'zod';

/**
 * First-run bootstrap for the desktop app. Everything mutable lives under the
 * Electron userData directory so an upgrade that replaces the application
 * bundle keeps the database, managed repositories and settings.
 */

export const SETTINGS_SCHEMA_VERSION = 1 as const;
export const DEFAULT_ADMIN_EMAIL = 'admin@orbit.local';

export interface DesktopPaths {
  userData: string;
  data: string;
  postgresData: string;
  repositories: string;
  logs: string;
  settingsFile: string;
}

export function resolveDesktopPaths(userData: string): DesktopPaths {
  const data = join(userData, 'data');
  return {
    userData,
    data,
    postgresData: join(data, 'postgres'),
    repositories: join(data, 'repositories'),
    logs: join(userData, 'logs'),
    settingsFile: join(userData, 'settings.json'),
  };
}

const settingsSchema = z
  .object({
    schemaVersion: z.literal(SETTINGS_SCHEMA_VERSION),
    adminEmail: z.string().email(),
    adminPassword: z.string().min(12).max(1024),
    sessionSecret: z.string().min(32).max(1024),
    databasePassword: z.string().min(16).max(1024),
    agentMode: z.enum(['fake', 'fa']),
  })
  .strict();

export type DesktopSettings = z.infer<typeof settingsSchema>;

/** Raised for unreadable or outdated settings; never includes the file contents. */
export class DesktopSettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DesktopSettingsError';
  }
}

export function validateSettings(value: unknown, source = 'settings'): DesktopSettings {
  const version = typeof value === 'object' && value !== null ? (value as { schemaVersion?: unknown }).schemaVersion : undefined;
  if (typeof version === 'number' && Number.isInteger(version) && version > SETTINGS_SCHEMA_VERSION) {
    throw new DesktopSettingsError(
      `Orbit desktop settings from ${source} use schema version ${version}, but this Orbit build supports version ${SETTINGS_SCHEMA_VERSION}. ` +
        `The file was written by a newer version of Orbit: upgrade Orbit instead of deleting ${source}.`,
    );
  }
  const result = settingsSchema.safeParse(value);
  if (result.success) return result.data;
  const details = result.error.issues.map((issue) => `${issue.path.join('.') || 'settings'}: ${issue.message}`).join('; ');
  throw new DesktopSettingsError(
    `Invalid Orbit desktop settings from ${source} (${details}). Delete the settings file to recreate it, or fix the listed fields.`,
  );
}

async function ensurePrivateDirectory(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700).catch(() => undefined);
}

/** Creates the data, PostgreSQL, repository and log directories with owner-only access. */
export async function ensureDesktopDirectories(paths: DesktopPaths): Promise<void> {
  for (const directory of [paths.userData, paths.data, paths.postgresData, paths.repositories, paths.logs]) {
    await ensurePrivateDirectory(directory);
  }
}

/** Writes settings atomically with owner-only permissions. */
export async function writeSettings(paths: DesktopPaths, settings: DesktopSettings): Promise<void> {
  const temporary = `${paths.settingsFile}.tmp`;
  await writeFile(temporary, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, paths.settingsFile);
  await chmod(paths.settingsFile, 0o600);
}

export interface LoadSettingsOptions {
  userData: string;
  env?: NodeJS.ProcessEnv;
  /** Injected for deterministic tests; must return a hex string. */
  generateSecret?: (bytes: number) => string;
}

/**
 * Loads the persisted settings, creating them on first run. Environment
 * variables override admin credentials and the agent mode for this launch but
 * are never written back to disk.
 */
export async function loadOrCreateSettings(options: LoadSettingsOptions): Promise<{ settings: DesktopSettings; created: boolean }> {
  const paths = resolveDesktopPaths(options.userData);
  await ensureDesktopDirectories(paths);
  const env = options.env ?? {};
  const generate = options.generateSecret ?? ((bytes: number) => randomBytes(bytes).toString('hex'));

  let settings: DesktopSettings;
  let created = false;
  let raw: string | undefined;
  try {
    raw = await readFile(paths.settingsFile, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }

  if (raw === undefined) {
    settings = validateSettings(
      {
        schemaVersion: SETTINGS_SCHEMA_VERSION,
        adminEmail: DEFAULT_ADMIN_EMAIL,
        adminPassword: generate(24),
        sessionSecret: generate(64),
        databasePassword: generate(32),
        agentMode: 'fake',
      },
      'generated defaults',
    );
    await writeSettings(paths, settings);
    created = true;
  } else {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new DesktopSettingsError(
        `Orbit desktop settings at ${paths.settingsFile} are not valid JSON. Delete the file to recreate it with new local credentials.`,
      );
    }
    settings = validateSettings(parsed, paths.settingsFile);
  }

  const overrides: Partial<DesktopSettings> = {};
  if (env.ORBIT_ADMIN_EMAIL) overrides.adminEmail = env.ORBIT_ADMIN_EMAIL;
  if (env.ORBIT_ADMIN_PASSWORD) overrides.adminPassword = env.ORBIT_ADMIN_PASSWORD;
  if (env.ORBIT_AGENT_MODE) overrides.agentMode = env.ORBIT_AGENT_MODE as DesktopSettings['agentMode'];
  if (Object.keys(overrides).length > 0) {
    settings = validateSettings({ ...settings, ...overrides }, 'environment overrides');
  }
  return { settings, created };
}

export function createDatabaseUrl(input: { port: number; user: string; password: string; database: string }): string {
  const user = encodeURIComponent(input.user);
  const password = encodeURIComponent(input.password);
  const database = encodeURIComponent(input.database);
  return `postgresql://${user}:${password}@127.0.0.1:${input.port}/${database}`;
}

export interface BackendEnvironmentInput {
  settings: DesktopSettings;
  paths: DesktopPaths;
  databaseUrl: string;
  apiPort: number;
  workerHealthPort: number;
}

/**
 * The environment handed to the API and worker child processes. Secrets stay
 * in this object: it is never serialized to the renderer or to IPC.
 */
export function buildBackendEnvironment(input: BackendEnvironmentInput): Record<string, string> {
  return {
    DATABASE_URL: input.databaseUrl,
    ORBIT_ADMIN_EMAIL: input.settings.adminEmail,
    ORBIT_ADMIN_PASSWORD: input.settings.adminPassword,
    ORBIT_SESSION_SECRET: input.settings.sessionSecret,
    ORBIT_REPOSITORY_ROOT: input.paths.repositories,
    ORBIT_AGENT_MODE: input.settings.agentMode,
    PORT: String(input.apiPort),
    ORBIT_BIND_HOST: '127.0.0.1',
    ORBIT_WORKER_HEALTH_PORT: String(input.workerHealthPort),
    ORBIT_WORKER_BIND_HOST: '127.0.0.1',
    COOKIE_SECURE: 'false',
  };
}

const AGENT_RUNTIME_ENV = [
  'ORBIT_FA_OUTPUT_MODE',
  'ORBIT_FA_PROVIDER',
  'ORBIT_FA_MODEL',
  'ORBIT_FA_CREDENTIAL_ENV',
  'ORBIT_FA_ALLOW_AMBIENT_AUTH',
  'ORBIT_FA_EXECUTABLE',
  'ORBIT_AGENT_MAX_RECORDS',
  'ORBIT_AGENT_MAX_RECORD_BYTES',
  'ORBIT_AGENT_MAX_LINE_BYTES',
  'ORBIT_AGENT_MAX_FILE_BYTES',
  'ORBIT_AGENT_MAX_OPEN_FILES',
] as const;

/**
 * Copies only real-agent configuration and the explicitly named provider
 * credentials from the Electron process into the backend child environment.
 * The renderer and IPC never receive this object.
 */
export function forwardAgentEnvironment(source: NodeJS.ProcessEnv): Record<string, string> {
  const forwarded: Record<string, string> = {};
  for (const name of AGENT_RUNTIME_ENV) {
    const value = source[name];
    if (value !== undefined) forwarded[name] = value;
  }
  for (const name of (source.ORBIT_FA_CREDENTIAL_ENV ?? '').split(',').map((entry) => entry.trim())) {
    const value = name ? source[name] : undefined;
    if (name && value !== undefined) forwarded[name] = value;
  }
  return forwarded;
}

export interface RuntimeLayout {
  backendRoot: string;
  apiEntry: string;
  workerEntry: string;
  migrateEntry: string;
  webRoot: string;
}

/**
 * In development the app runs from the monorepo checkout. In a packaged build
 * electron-builder copies the backend sources to `resources/backend` and the
 * built web assets to `resources/web`.
 */
export function resolveRuntimeLayout(input: { appPath: string; resourcesPath: string; isPackaged: boolean }): RuntimeLayout {
  if (input.isPackaged) {
    const backendRoot = join(input.resourcesPath, 'backend');
    return {
      backendRoot,
      apiEntry: join(backendRoot, 'api.mjs'),
      workerEntry: join(backendRoot, 'worker.mjs'),
      migrateEntry: join(backendRoot, 'migrate.mjs'),
      webRoot: join(input.resourcesPath, 'web'),
    };
  }
  const backendRoot = resolve(input.appPath, '..', '..');
  return {
    backendRoot,
    apiEntry: join(backendRoot, 'apps/api/src/server.ts'),
    workerEntry: join(backendRoot, 'apps/worker/src/server.ts'),
    migrateEntry: join(backendRoot, 'packages/database/src/migrate.ts'),
    webRoot: join(backendRoot, 'apps/web/dist'),
  };
}
