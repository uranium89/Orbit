import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { JsonlParser } from '@orbit/core';
import type { AgentRecord } from '@orbit/contracts';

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

export async function executeAgent(adapter: AgentAdapter, options: { cwd: string; prompt: string; timeoutMs: number; runId?: string }): Promise<{ exitCode: number | null; records: AgentRecord[]; errors: string[]; stderr: string }> {
  const command = adapter.buildCommand(options.prompt);
  const parser = new JsonlParser();
  const records: AgentRecord[] = [];
  let stderr = '';
  const child = spawn(command.executable, command.args, {
    cwd: options.cwd,
    env: {
      PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
      HOME: '/tmp',
      TMPDIR: '/tmp',
      ...(options.runId ? { ORBIT_RUN_ID: options.runId } : {}),
    },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => records.push(...parser.push(chunk)));
  child.stderr.on('data', (chunk: string) => { stderr = `${stderr}${chunk}`.slice(-65_536); });
  const timeout = setTimeout(() => {
    if (child.pid) {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    }
  }, options.timeoutMs);
  const exitCode = await new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  }).finally(() => clearTimeout(timeout));
  records.push(...parser.end());
  return { exitCode, records, errors: parser.errors, stderr };
}
