import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AgentRecordStream } from '@orbit/core';
import type { AgentRecord } from '@orbit/contracts';

import { assertWorkspacePath, buildAgentEnvironment, findExecutable, isolateCommand, prepareAgentWorkspace } from './isolation.ts';

export interface AgentCommand {
  executable: string;
  args: string[];
  /** Optional stdin protocol payload, e.g. the fa RPC prompt command. */
  stdin?: string;
}

export interface AgentAdapter {
  buildCommand(prompt: string): AgentCommand;
  /** Fails before a child is spawned when mode-specific configuration is unusable. */
  preflight?(): void;
  /** Provider credential variable names to forward to this agent only. */
  readonly credentialEnv?: readonly string[];
  /** The record type that closes this adapter's stream. */
  readonly terminalType?: string;
}

export interface FaAdapterOptions {
  executable?: string;
  outputMode?: 'json' | 'rpc';
  provider?: string;
  model?: string;
  /** Names only. Values are read from the worker environment at spawn time. */
  credentialEnv?: readonly string[];
  allowAmbientAuth?: boolean;
  env?: NodeJS.ProcessEnv;
}

/**
 * Real fa CLI adapter. The prompt is argv for JSON mode and an RPC `prompt`
 * command on stdin for RPC mode, matching the installed CLI (fa 0.4.0 / pi).
 */
export class FaAdapter implements AgentAdapter {
  private readonly options: FaAdapterOptions;
  readonly terminalType = 'agent_settled';

  constructor(options: FaAdapterOptions = {}) {
    this.options = options;
  }

  get credentialEnv(): readonly string[] {
    return this.options.credentialEnv ?? [];
  }

  preflight(): void {
    const env = this.options.env ?? process.env;
    const executable = this.options.executable ?? 'fa';
    const found = executable.includes('/') ? (existsSync(executable) ? executable : null) : findExecutable(executable, env.PATH ?? '');
    if (!found) {
      throw new Error(`FA_EXECUTABLE_NOT_FOUND: ${executable} was not found on PATH. Install the fa CLI or set ORBIT_FA_EXECUTABLE.`);
    }
    if (!this.options.model) {
      throw new Error('FA_MODEL_MISSING: ORBIT_FA_MODEL is not set. Choose an installed model with `fa --list-models`.');
    }
    if (this.credentialEnv.length === 0 && !this.options.allowAmbientAuth) {
      throw new Error(
        'FA_CREDENTIALS_UNCONFIGURED: set ORBIT_FA_CREDENTIAL_ENV to the provider credential variable name (for example FPT_API_KEY), or ORBIT_FA_ALLOW_AMBIENT_AUTH=1 for a provider that needs no credentials.',
      );
    }
    for (const name of this.credentialEnv) {
      if (!env[name]?.trim()) throw new Error(`FA_CREDENTIAL_MISSING: ${name} is not set in the worker environment.`);
    }
  }

  buildCommand(prompt: string): AgentCommand {
    const mode = this.options.outputMode ?? 'json';
    const modelArgs = [...(this.options.provider ? ['--provider', this.options.provider] : []), ...(this.options.model ? ['--model', this.options.model] : [])];
    const executable = this.options.executable ?? 'fa';
    if (mode === 'rpc') {
      return {
        executable,
        args: ['--mode', 'rpc', '--no-session', ...modelArgs],
        stdin: `${JSON.stringify({ type: 'prompt', message: prompt })}\n`,
      };
    }
    return { executable, args: ['--mode', 'json', '--print', '--no-session', ...modelArgs, prompt] };
  }
}

export class FakeAgentAdapter implements AgentAdapter {
  readonly terminalType = 'done';

  buildCommand(prompt: string): AgentCommand {
    return {
      executable: process.execPath,
      args: [fileURLToPath(new URL('./fake-agent.mjs', import.meta.url)), '--mode', 'json', '--print', '--no-session', prompt],
    };
  }
}

export function createAgentAdapter(mode: 'fake' | 'fa', faOptions: FaAdapterOptions = {}): AgentAdapter {
  return mode === 'fake' ? new FakeAgentAdapter() : new FaAdapter(faOptions);
}

export interface ExecuteAgentOptions {
  cwd: string;
  prompt: string;
  timeoutMs: number;
  runId?: string;
  maxLineBytes?: number;
  maxRecordBytes?: number;
  maxRecords?: number;
  maxFileBytes?: number;
  maxOpenFiles?: number;
  prlimitPath?: string | null;
}

/**
 * Runs an untrusted agent in a bounded child process: allowlisted environment,
 * workspace-local HOME/TMPDIR, rlimits, process-group timeout kill, and a
 * JSONL stream that reports malformed/oversized/out-of-order records instead
 * of throwing from an I/O callback.
 */
export async function executeAgent(
  adapter: AgentAdapter,
  options: ExecuteAgentOptions,
): Promise<{ exitCode: number | null; records: AgentRecord[]; errors: string[]; stderr: string }> {
  adapter.preflight?.();
  const workspace = assertWorkspacePath(options.cwd);
  prepareAgentWorkspace(workspace);
  const command = adapter.buildCommand(options.prompt);
  const isolated = isolateCommand(command, {
    timeoutMs: options.timeoutMs,
    ...(options.maxFileBytes !== undefined ? { maxFileBytes: options.maxFileBytes } : {}),
    ...(options.maxOpenFiles !== undefined ? { maxOpenFiles: options.maxOpenFiles } : {}),
    ...(options.prlimitPath !== undefined ? { prlimitPath: options.prlimitPath } : {}),
  });
  const stream = new AgentRecordStream({
    ...(options.maxLineBytes !== undefined ? { maxLineBytes: options.maxLineBytes } : {}),
    ...(options.maxRecordBytes !== undefined ? { maxRecordBytes: options.maxRecordBytes } : {}),
    ...(options.maxRecords !== undefined ? { maxRecords: options.maxRecords } : {}),
    ...(adapter.terminalType ? { terminalType: adapter.terminalType } : {}),
  });
  const records: AgentRecord[] = [];
  let stderr = '';
  let settled = false;

  const child = spawn(isolated.executable, isolated.args, {
    cwd: workspace,
    env: buildAgentEnvironment({
      workspace,
      ...(options.runId ? { runId: options.runId } : {}),
      ...(adapter.credentialEnv ? { extraAllowlist: adapter.credentialEnv } : {}),
    }),
    detached: true,
    stdio: [command.stdin !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'],
  });

  let stdinClosed = false;
  const closeStdin = (): void => {
    if (stdinClosed || !child.stdin || child.stdin.destroyed) return;
    stdinClosed = true;
    child.stdin.end();
  };
  child.stdin?.on('error', () => undefined);
  if (command.stdin !== undefined) {
    try {
      child.stdin?.write(command.stdin);
    } catch {
      closeStdin();
    }
  }

  const kill = (): void => {
    if (!child.pid) return;
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  };
  const timeout = setTimeout(() => {
    kill();
    closeStdin();
  }, options.timeoutMs);

  child.stdout?.setEncoding('utf8');
  child.stderr?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    if (settled) return;
    records.push(...stream.push(chunk));
    if (stream.terminalSeen) closeStdin();
    if (stream.limitReached && !stream.terminalSeen) kill();
  });
  child.stderr?.on('data', (chunk: string) => {
    stderr = `${stderr}${chunk}`.slice(-65_536);
  });

  const exitCode = await new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  }).finally(() => {
    settled = true;
    clearTimeout(timeout);
    closeStdin();
  });
  records.push(...stream.end());
  return { exitCode, records, errors: stream.errors, stderr };
}
