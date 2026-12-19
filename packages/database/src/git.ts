import { execFile } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);

/**
 * The only environment a git child may see. System/global config, credential
 * helpers and askpass are disabled so a merge can never borrow ambient
 * developer credentials: the repository's own authorized remote is all it gets.
 */
export function gitEnvironment(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return {
    PATH: source.PATH ?? '',
    HOME: source.HOME ?? '/tmp',
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_ASKPASS: '',
    SSH_ASKPASS: '',
  };
}

export async function git(args: readonly string[], cwd?: string): Promise<string> {
  const result = await execute('git', [...args], {
    ...(cwd ? { cwd } : {}),
    env: gitEnvironment(),
    maxBuffer: 10 * 1024 * 1024,
    timeout: 30_000,
  });
  return result.stdout.trim();
}

/** Reads a branch head from a bare or working repository without cloning it. */
export async function branchHead(repositoryPath: string, branch: string): Promise<string | null> {
  try {
    return await git(['--git-dir', repositoryPath, 'rev-parse', '--verify', `refs/heads/${branch}`]);
  } catch {
    return null;
  }
}

export function managedRepositoryPath(root: string, projectId: string): string {
  const path = resolve(root, `${projectId}.git`);
  const rootPath = resolve(root);
  if (!path.startsWith(`${rootPath}${sep}`)) throw new Error('REPOSITORY_PATH_OUTSIDE_ROOT');
  return path;
}

export async function createManagedRepository(root: string, projectId: string): Promise<string> {
  const repositoryPath = managedRepositoryPath(root, projectId);
  await mkdir(dirname(repositoryPath), { recursive: true });
  await git(['init', '--bare', '--initial-branch=main', repositoryPath]);
  const seed = resolve(root, `${projectId}-seed`);
  await mkdir(seed, { recursive: true });
  await git(['init', '--initial-branch=main', seed]);
  await git(['config', 'user.email', 'orbit@localhost'], seed);
  await git(['config', 'user.name', 'Orbit bootstrap'], seed);
  const { writeFile } = await import('node:fs/promises');
  await writeFile(resolve(seed, 'README.md'), '# Orbit managed repository\n\nAgent changes require human approval.\n', { flag: 'wx' });
  await writeFile(
    resolve(seed, '.orbit.yml'),
    'version: 1\ngates:\n  - id: tests\n    command: node --test\n  - id: security\n    command: node scripts/security-check.mjs\n',
    { flag: 'wx' },
  );
  await mkdir(resolve(seed, 'scripts'), { recursive: true });
  await writeFile(
    resolve(seed, 'scripts/security-check.mjs'),
    "import { readFileSync } from 'node:fs';\nconst source = readFileSync(new URL('../agent.js', import.meta.url), 'utf8');\nif (source.includes('child_process')) process.exit(1);\nconsole.log('Generated module has no process execution import');\n",
    { flag: 'wx' },
  );
  await git(['add', '--', 'README.md', '.orbit.yml', 'scripts/security-check.mjs'], seed);
  await git(['commit', '-m', 'Initialize managed repository'], seed);
  await git(['remote', 'add', 'origin', repositoryPath], seed);
  await git(['push', 'origin', 'main'], seed);
  await git(['symbolic-ref', 'HEAD', 'refs/heads/main'], repositoryPath);
  return repositoryPath;
}

/** Compensating cleanup when the database half of project creation fails. */
export async function removeManagedRepository(root: string, projectId: string): Promise<void> {
  await rm(managedRepositoryPath(root, projectId), { recursive: true, force: true });
  await rm(resolve(root, `${projectId}-seed`), { recursive: true, force: true });
}
