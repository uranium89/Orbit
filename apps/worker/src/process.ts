import { spawn } from 'node:child_process';

import { assertWorkspacePath, buildAgentEnvironment, isolateCommand, prepareAgentWorkspace } from './isolation.ts';

export interface GateOptions {
  maxFileBytes?: number;
  maxOpenFiles?: number;
  prlimitPath?: string | null;
}

/**
 * Runs a repository-declared quality gate inside the checkout with the same
 * credential-free environment and rlimits as the agent, plus a process-group
 * timeout kill and bounded output.
 */
export function runGate(command: string, cwd: string, timeoutMs: number, options: GateOptions = {}): Promise<{ code: number | null; output: string }> {
  const workspace = assertWorkspacePath(cwd);
  prepareAgentWorkspace(workspace);
  const isolated = isolateCommand(
    { executable: '/bin/sh', args: ['-c', command] },
    {
      timeoutMs,
      ...(options.maxFileBytes !== undefined ? { maxFileBytes: options.maxFileBytes } : {}),
      ...(options.maxOpenFiles !== undefined ? { maxOpenFiles: options.maxOpenFiles } : {}),
      ...(options.prlimitPath !== undefined ? { prlimitPath: options.prlimitPath } : {}),
    },
  );
  const child = spawn(isolated.executable, isolated.args, {
    cwd: workspace,
    env: buildAgentEnvironment({ workspace }),
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    output = `${output}${chunk}`.slice(-100_000);
  });
  child.stderr.on('data', (chunk: string) => {
    output = `${output}${chunk}`.slice(-100_000);
  });
  const timeout = setTimeout(() => {
    output = `${output}\nGate timed out after ${timeoutMs}ms`;
    if (child.pid) {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    }
  }, timeoutMs);
  return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => resolve({ code, output }));
  }).finally(() => clearTimeout(timeout));
}
