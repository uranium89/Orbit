import { spawn } from 'node:child_process';

export function runGate(command: string, cwd: string, timeoutMs: number): Promise<{ code: number | null; output: string }> {
  const child = spawn('/bin/sh', ['-c', command], {
    cwd,
    env: { PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin', HOME: '/tmp', TMPDIR: '/tmp', CI: '1' },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => { output = `${output}${chunk}`.slice(-100_000); });
  child.stderr.on('data', (chunk: string) => { output = `${output}${chunk}`.slice(-100_000); });
  const timeout = setTimeout(() => {
    output = `${output}\nGate timed out after ${timeoutMs}ms`;
    if (child.pid) {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    }
  }, timeoutMs);
  return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => resolve({ code, output }));
  }).finally(() => clearTimeout(timeout));
}
