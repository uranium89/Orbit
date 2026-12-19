import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AgentRecordStream } from '@orbit/core';
import type { AgentRecord } from '@orbit/contracts';

import { assertWorkspacePath, buildAgentEnvironment, isolateCommand, prepareAgentWorkspace } from './isolation.ts';

export interface AgentCommand {
  executable: string;
  args: string[];
}

export interface AgentAdapter {
  buildCommand(prompt: string): AgentCommand;
}

export class FaAdapter implements AgentAdapter {
  private readonly options: { executable?: string; outputMode?: 'json' | 'rpc' };

  constructor(options: { executable?: string; outputMode?: 'json' | 'rpc' } = {}) {
    this.options = options;
  }

  buildCommand(prompt: string): AgentCommand {
    return {
      executable: this.options.executable ?? 'fa',
      args: ['--mode', this.options.outputMode ?? 'json', '--print', '--no-session', prompt],
    };
  }
}

export class FakeAgentAdapter implements AgentAdapter {
  buildCommand(prompt: string): AgentCommand {
    return {
      executable: process.execPath,
      args: [fileURLToPath(new URL('./fake-agent.mjs', import.meta.url)), '--mode', 'json', '--print', '--no-session', prompt],
    };
  }
}

export function createAgentAdapter(mode: 'fake' | 'fa'): AgentAdapter {
  return mode === 'fake' ? new FakeAgentAdapter() : new FaAdapter({ outputMode: process.env.FA_OUTPUT_MODE === 'rpc' ? 'rpc' : 'json' });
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
  });
  const records: AgentRecord[] = [];
  let stderr = '';
  let settled = false;

  const child = spawn(isolated.executable, isolated.args, {
    cwd: workspace,
    env: buildAgentEnvironment({ workspace, ...(options.runId ? { runId: options.runId } : {}) }),
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const kill = (): void => {
    if (!child.pid) return;
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  };
  const timeout = setTimeout(kill, options.timeoutMs);

  child.stdout?.setEncoding('utf8');
  child.stderr?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    if (settled) return;
    records.push(...stream.push(chunk));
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
  });
  records.push(...stream.end());
  return { exitCode, records, errors: stream.errors, stderr };
}
