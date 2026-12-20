import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';

/** The only host variables an agent may inherit. Everything else is dropped. */
// ELECTRON_RUN_AS_NODE and LD_LIBRARY_PATH are runtime plumbing, not credentials:
// the desktop app runs the backend under Electron, so the fake agent child is
// the Electron binary in Node mode and may need the AppImage's library path.
export const AGENT_ENV_ALLOWLIST = ['PATH', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'TERM', 'ELECTRON_RUN_AS_NODE', 'LD_LIBRARY_PATH'] as const;

export interface AgentWorkspacePaths {
  root: string;
  home: string;
  tmp: string;
  config: string;
  cache: string;
  data: string;
}

export function agentWorkspacePaths(workspace: string): AgentWorkspacePaths {
  const root = resolve(workspace, '.orbit-agent');
  return {
    root,
    home: resolve(root, 'home'),
    tmp: resolve(root, 'tmp'),
    config: resolve(root, 'config'),
    cache: resolve(root, 'cache'),
    data: resolve(root, 'data'),
  };
}

export function prepareAgentWorkspace(workspace: string): AgentWorkspacePaths {
  const paths = agentWorkspacePaths(workspace);
  for (const path of [paths.home, paths.tmp, paths.config, paths.cache, paths.data]) {
    mkdirSync(path, { recursive: true, mode: 0o700 });
  }
  return paths;
}

/**
 * Resolves a workspace and, when a root is supplied, rejects traversal and
 * symlink escapes. Agent and gate processes may only run inside the checkout.
 */
export function assertWorkspacePath(workspace: string, root?: string): string {
  const resolved = resolve(workspace);
  if (!root) return resolved;
  const resolvedRoot = resolve(root);
  const real = existsSync(resolved) ? realpathSync(resolved) : resolved;
  const realRoot = existsSync(resolvedRoot) ? realpathSync(resolvedRoot) : resolvedRoot;
  const relation = relative(realRoot, real);
  if (relation.startsWith('..') || isAbsolute(relation)) throw new Error('WORKSPACE_OUTSIDE_ROOT');
  return resolved;
}

/**
 * Builds the child environment from an allowlist. HOME, TMPDIR and XDG paths
 * live inside the workspace so the agent cannot read another process's files
 * through a shared /tmp or the worker's home directory. Docker endpoints and
 * credentials are intentionally absent.
 */
export function buildAgentEnvironment(input: {
  base?: NodeJS.ProcessEnv;
  workspace: string;
  runId?: string;
  /** Explicit provider credential names for the fa child only; gates never pass this. */
  extraAllowlist?: readonly string[];
}): Record<string, string> {
  const base = input.base ?? process.env;
  const environment: Record<string, string> = {};
  for (const key of [...AGENT_ENV_ALLOWLIST, ...(input.extraAllowlist ?? [])]) {
    const value = base[key];
    if (value !== undefined && value !== '') environment[key] = value;
  }
  const paths = agentWorkspacePaths(input.workspace);
  environment.HOME = paths.home;
  environment.TMPDIR = paths.tmp;
  environment.TMP = paths.tmp;
  environment.TEMP = paths.tmp;
  environment.XDG_CONFIG_HOME = paths.config;
  environment.XDG_CACHE_HOME = paths.cache;
  environment.XDG_DATA_HOME = paths.data;
  environment.NO_COLOR = '1';
  environment.CI = '1';
  if (input.runId) environment.ORBIT_RUN_ID = input.runId;
  return environment;
}

export function findExecutable(name: string, pathValue: string = process.env.PATH ?? ''): string | null {
  for (const directory of pathValue.split(':')) {
    if (!directory) continue;
    const candidate = resolve(directory, name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export interface ResourceLimitOptions {
  timeoutMs: number;
  maxFileBytes?: number;
  maxOpenFiles?: number;
}

export function resourceLimitArgs(options: ResourceLimitOptions): string[] {
  const cpuSeconds = Math.max(1, Math.ceil(options.timeoutMs / 1_000));
  return [`--cpu=${cpuSeconds}`, `--fsize=${options.maxFileBytes ?? 64 * 1024 * 1024}`, `--nofile=${options.maxOpenFiles ?? 1_024}`, '--core=0'];
}

/**
 * Wraps a command with hard rlimits when prlimit is available. The timeout in
 * the worker still kills the process group; RLIMIT_CPU is the last-resort cap.
 */
export function isolateCommand(
  command: { executable: string; args: string[] },
  options: ResourceLimitOptions & { prlimitPath?: string | null },
): { executable: string; args: string[] } {
  const prlimit = options.prlimitPath === undefined ? findExecutable('prlimit') : options.prlimitPath;
  if (!prlimit) return command;
  return {
    executable: prlimit,
    args: [...resourceLimitArgs(options), '--', command.executable, ...command.args],
  };
}
