import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import {
  buildBackendEnvironment,
  createDatabaseUrl,
  DesktopSettingsError,
  ensureDesktopDirectories,
  forwardAgentEnvironment,
  loadOrCreateSettings,
  resolveDesktopPaths,
  resolveRuntimeLayout,
  SETTINGS_SCHEMA_VERSION,
} from '../../apps/desktop/src/bootstrap';

const temporaryDirectories: string[] = [];
afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function userData(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-desktop-'));
  temporaryDirectories.push(directory);
  return directory;
}

const deterministicSecret = (bytes: number) => `secret-${bytes}`.padEnd(bytes * 2, 'x');

describe('desktop bootstrap paths', () => {
  it('keeps every mutable artifact under the Electron userData directory', () => {
    const paths = resolveDesktopPaths('/home/user/.config/Orbit');
    expect(paths).toMatchObject({
      userData: '/home/user/.config/Orbit',
      data: '/home/user/.config/Orbit/data',
      postgresData: '/home/user/.config/Orbit/data/postgres',
      repositories: '/home/user/.config/Orbit/data/repositories',
      logs: '/home/user/.config/Orbit/logs',
      settingsFile: '/home/user/.config/Orbit/settings.json',
    });
  });

  it('creates private directories that survive upgrades', async () => {
    const root = await userData();
    const paths = resolveDesktopPaths(root);
    await ensureDesktopDirectories(paths);
    await ensureDesktopDirectories(paths);
    for (const directory of [paths.data, paths.postgresData, paths.repositories, paths.logs]) {
      expect((await stat(directory)).isDirectory()).toBe(true);
      expect((await stat(directory)).mode & 0o777).toBe(0o700);
    }
  });

  it('resolves the monorepo layout in development and the packaged resources in production', () => {
    const development = resolveRuntimeLayout({ appPath: '/repo/apps/desktop', resourcesPath: '', isPackaged: false });
    expect(development).toMatchObject({
      backendRoot: '/repo',
      apiEntry: '/repo/apps/api/src/server.ts',
      workerEntry: '/repo/apps/worker/src/server.ts',
      migrateEntry: '/repo/packages/database/src/migrate.ts',
      webRoot: '/repo/apps/web/dist',
    });

    const production = resolveRuntimeLayout({ appPath: '/opt/Orbit/resources/app', resourcesPath: '/opt/Orbit/resources', isPackaged: true });
    expect(production).toMatchObject({
      backendRoot: '/opt/Orbit/resources/backend',
      apiEntry: '/opt/Orbit/resources/backend/api.mjs',
      workerEntry: '/opt/Orbit/resources/backend/worker.mjs',
      migrateEntry: '/opt/Orbit/resources/backend/migrate.mjs',
      webRoot: '/opt/Orbit/resources/web',
    });
  });
});

describe('desktop settings bootstrap', () => {
  it('generates and persists secrets on first run with owner-only permissions', async () => {
    const root = await userData();
    const paths = resolveDesktopPaths(root);
    await ensureDesktopDirectories(paths);

    const first = await loadOrCreateSettings({ userData: root, generateSecret: deterministicSecret });
    expect(first.created).toBe(true);
    expect(first.settings.schemaVersion).toBe(SETTINGS_SCHEMA_VERSION);
    expect(first.settings.adminEmail).toBe('admin@orbit.local');
    expect(first.settings.sessionSecret).toHaveLength(128);
    expect(first.settings.databasePassword).toHaveLength(64);
    expect((await stat(paths.settingsFile)).mode & 0o777).toBe(0o600);

    const persisted = JSON.parse(await readFile(paths.settingsFile, 'utf8'));
    expect(persisted).toEqual(first.settings);

    const second = await loadOrCreateSettings({ userData: root, generateSecret: () => 'different' });
    expect(second.created).toBe(false);
    expect(second.settings).toEqual(first.settings);
  });

  it('honours documented environment overrides without persisting them into an existing file', async () => {
    const root = await userData();
    const first = await loadOrCreateSettings({ userData: root, generateSecret: deterministicSecret });
    const overridden = await loadOrCreateSettings({
      userData: root,
      generateSecret: deterministicSecret,
      env: { ORBIT_ADMIN_EMAIL: 'operator@example.com', ORBIT_ADMIN_PASSWORD: 'operator-password', ORBIT_AGENT_MODE: 'fa' },
    });
    expect(overridden.created).toBe(false);
    expect(overridden.settings).toMatchObject({
      adminEmail: 'operator@example.com',
      adminPassword: 'operator-password',
      agentMode: 'fa',
      sessionSecret: first.settings.sessionSecret,
    });
  });

  it('tells the user to upgrade Orbit when the settings file comes from a newer version', async () => {
    const root = await userData();
    const paths = resolveDesktopPaths(root);
    await ensureDesktopDirectories(paths);
    await writeFile(
      paths.settingsFile,
      JSON.stringify({
        schemaVersion: SETTINGS_SCHEMA_VERSION + 1,
        adminEmail: 'a@b.c',
        adminPassword: 'password-123',
        sessionSecret: 'x'.repeat(32),
        databasePassword: 'y'.repeat(16),
        agentMode: 'fake',
      }),
      { mode: 0o600 },
    );

    const error = await loadOrCreateSettings({ userData: root }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DesktopSettingsError);
    expect((error as Error).message).toMatch(/newer version of Orbit/i);
    expect((error as Error).message).toMatch(/upgrade/i);
    expect((error as Error).message).toContain(paths.settingsFile);
  });

  it('rejects a corrupt or outdated settings file without echoing its contents', async () => {
    const root = await userData();
    const paths = resolveDesktopPaths(root);
    await ensureDesktopDirectories(paths);
    await writeFile(paths.settingsFile, JSON.stringify({ schemaVersion: 99, sessionSecret: 'leaked-secret' }), { mode: 0o600 });

    const error = await loadOrCreateSettings({ userData: root }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DesktopSettingsError);
    expect((error as Error).message).toContain(paths.settingsFile);
    expect((error as Error).message).not.toContain('leaked-secret');
  });

  it('builds an encoded local database URL', () => {
    expect(createDatabaseUrl({ port: 55432, user: 'orbit', password: 'p@ss word', database: 'orbit' })).toBe(
      'postgresql://orbit:p%40ss%20word@127.0.0.1:55432/orbit',
    );
  });

  it('passes secrets only through the backend child environment', async () => {
    const root = await userData();
    const paths = resolveDesktopPaths(root);
    await ensureDesktopDirectories(paths);
    const { settings } = await loadOrCreateSettings({ userData: root, generateSecret: deterministicSecret });
    const environment = buildBackendEnvironment({
      settings,
      paths,
      databaseUrl: 'postgresql://orbit:placeholder@127.0.0.1:55432/orbit',
      apiPort: 4100,
      workerHealthPort: 4101,
    });
    expect(environment).toMatchObject({
      DATABASE_URL: 'postgresql://orbit:placeholder@127.0.0.1:55432/orbit',
      ORBIT_ADMIN_EMAIL: settings.adminEmail,
      ORBIT_ADMIN_PASSWORD: settings.adminPassword,
      ORBIT_SESSION_SECRET: settings.sessionSecret,
      ORBIT_REPOSITORY_ROOT: paths.repositories,
      ORBIT_AGENT_MODE: 'fake',
      PORT: '4100',
      ORBIT_WORKER_HEALTH_PORT: '4101',
    });
    expect(environment.COOKIE_SECURE).toBe('false');
  });

  it('forwards only real-agent configuration and named provider credentials to the backend child', () => {
    const forwarded = forwardAgentEnvironment({
      ORBIT_FA_MODEL: 'fpt/model-id',
      ORBIT_FA_CREDENTIAL_ENV: 'FPT_API_KEY',
      FPT_API_KEY: 'placeholder-provider-credential',
      OPENAI_API_KEY: 'not-listed',
      DATABASE_URL: 'postgresql://orbit:placeholder@127.0.0.1:55432/orbit',
      ORBIT_SESSION_SECRET: 'not-forwarded',
    });

    expect(forwarded).toEqual({
      ORBIT_FA_MODEL: 'fpt/model-id',
      ORBIT_FA_CREDENTIAL_ENV: 'FPT_API_KEY',
      FPT_API_KEY: 'placeholder-provider-credential',
    });
  });
});

// Keep the import of pathToFileURL meaningful for linters that flag unused globals in tests.
void pathToFileURL;
void resolve;
