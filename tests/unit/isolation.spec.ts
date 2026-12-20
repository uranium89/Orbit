import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { AGENT_ENV_ALLOWLIST, assertWorkspacePath, buildAgentEnvironment, isolateCommand } from '../../apps/worker/src/isolation';

const temporaryDirectories: string[] = [];
afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function workspace(): Promise<string> {
  const directory = await mkdtemp(resolve(tmpdir(), 'orbit-isolation-'));
  temporaryDirectories.push(directory);
  return directory;
}

describe('agent environment isolation', () => {
  it('forwards only allowlisted variables and never credentials or Docker endpoints', async () => {
    const directory = await workspace();
    const base = {
      PATH: '/usr/local/bin:/usr/bin',
      LANG: 'C.UTF-8',
      HOME: '/root',
      DATABASE_URL: 'postgresql://orbit:super-secret@db:5432/orbit',
      DOCKER_HOST: 'unix:///var/run/docker.sock',
      DOCKER_CONFIG: '/root/.docker',
      GITHUB_TOKEN: ['ghp', 'abcdefghijklmnopqrstuvwxyz123456'].join('_'),
      ORBIT_SESSION_SECRET: 'session-secret',
      HTTPS_PROXY: 'http://proxy:3128',
    };
    const environment = buildAgentEnvironment({ base, workspace: directory, runId: 'run-1' });

    expect(environment.PATH).toBe(base.PATH);
    expect(environment.LANG).toBe(base.LANG);
    for (const key of ['DATABASE_URL', 'DOCKER_HOST', 'DOCKER_CONFIG', 'GITHUB_TOKEN', 'ORBIT_SESSION_SECRET', 'HTTPS_PROXY']) {
      expect(environment[key]).toBeUndefined();
    }
    for (const key of ['DATABASE_URL', 'DOCKER_HOST', 'DOCKER_CONFIG', 'GITHUB_TOKEN', 'ORBIT_SESSION_SECRET', 'HTTPS_PROXY'] as const) {
      expect(Object.values(environment)).not.toContain(base[key]);
    }
    expect(environment.HOME?.startsWith(directory)).toBe(true);
    expect(environment.TMPDIR?.startsWith(directory)).toBe(true);
    expect(environment.ORBIT_RUN_ID).toBe('run-1');
    expect(
      Object.keys(environment).every(
        (key) =>
          AGENT_ENV_ALLOWLIST.includes(key as never) ||
          key.startsWith('XDG_') ||
          ['HOME', 'TMPDIR', 'TMP', 'TEMP', 'NO_COLOR', 'CI', 'ORBIT_RUN_ID'].includes(key),
      ),
    ).toBe(true);
  });

  it('forwards the Electron runtime variables the desktop fake agent needs', async () => {
    const directory = await workspace();
    const environment = buildAgentEnvironment({
      base: { PATH: '/usr/bin', ELECTRON_RUN_AS_NODE: '1', LD_LIBRARY_PATH: '/opt/Orbit/lib' },
      workspace: directory,
    });
    expect(environment.ELECTRON_RUN_AS_NODE).toBe('1');
    expect(environment.LD_LIBRARY_PATH).toBe('/opt/Orbit/lib');
  });

  it('forwards only explicitly named provider credentials to the agent child', async () => {
    const directory = await workspace();
    const base = {
      PATH: '/usr/local/bin:/usr/bin',
      FPT_API_KEY: 'placeholder-fpt',
      OPENAI_API_KEY: 'placeholder-openai',
      DATABASE_URL: 'postgresql://orbit:super-secret@db:5432/orbit',
    };
    const environment = buildAgentEnvironment({ base, workspace: directory, extraAllowlist: ['FPT_API_KEY'] });

    expect(environment.FPT_API_KEY).toBe('placeholder-fpt');
    expect(environment.OPENAI_API_KEY).toBeUndefined();
    expect(environment.DATABASE_URL).toBeUndefined();
  });

  it('confines the workspace to the allowed root and rejects traversal or symlink escapes', async () => {
    const root = await workspace();
    const inside = resolve(root, 'run');
    expect(assertWorkspacePath(inside, root)).toBe(inside);
    expect(() => assertWorkspacePath(resolve(root, '..', 'outside'), root)).toThrow('WORKSPACE_OUTSIDE_ROOT');
    expect(() => assertWorkspacePath('/etc', root)).toThrow('WORKSPACE_OUTSIDE_ROOT');

    const link = resolve(root, 'escape');
    await symlink('/etc', link);
    expect(() => assertWorkspacePath(link, root)).toThrow('WORKSPACE_OUTSIDE_ROOT');
  });
});

describe('resource boundaries', () => {
  it('wraps the agent command with hard rlimits when prlimit is available', () => {
    const command = { executable: '/usr/bin/node', args: ['agent.mjs', 'prompt'] };
    const isolated = isolateCommand(command, { timeoutMs: 5_000, prlimitPath: '/usr/bin/prlimit', maxFileBytes: 1_024, maxOpenFiles: 64 });
    expect(isolated.executable).toBe('/usr/bin/prlimit');
    expect(isolated.args).toEqual(['--cpu=5', '--fsize=1024', '--nofile=64', '--core=0', '--', '/usr/bin/node', 'agent.mjs', 'prompt']);
  });

  it('returns the original command when prlimit is unavailable', () => {
    const command = { executable: '/usr/bin/node', args: ['agent.mjs'] };
    expect(isolateCommand(command, { timeoutMs: 5_000, prlimitPath: null })).toEqual(command);
  });
});
