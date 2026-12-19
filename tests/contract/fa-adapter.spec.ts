import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { executeAgent, FaAdapter } from '../../apps/worker/src/agent';

async function fixtureProgram(source: string): Promise<{ directory: string; executable: string }> {
  const directory = await mkdtemp(resolve(tmpdir(), 'orbit-fa-contract-'));
  const executable = resolve(directory, 'fa-fixture.mjs');
  await writeFile(executable, `#!/usr/bin/env node\n${source}\n`);
  await chmod(executable, 0o755);
  return { directory, executable };
}

describe('fa adapter contract', () => {
  it.each(['json', 'rpc'] as const)('constructs real fa --mode %s invocation without model access', async (mode) => {
    const { directory, executable } = await fixtureProgram(
      `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(resolve(tmpdir(), 'unused.json'))}, '{}');`,
    );
    const capture = resolve(directory, 'arguments.json');
    await writeFile(
      executable,
      `#!/usr/bin/env node\nimport { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(capture)}, JSON.stringify({ args: process.argv.slice(2), secret: process.env.ORBIT_CONTRACT_SECRET ?? null, docker: process.env.DOCKER_HOST ?? null, database: process.env.DATABASE_URL ?? null, home: process.env.HOME, tmpdir: process.env.TMPDIR }));\nconsole.log(JSON.stringify({ type: 'done' }));\n`,
    );
    await chmod(executable, 0o755);
    const previous = { secret: process.env.ORBIT_CONTRACT_SECRET, docker: process.env.DOCKER_HOST, database: process.env.DATABASE_URL };
    process.env.ORBIT_CONTRACT_SECRET = 'must-not-reach-child';
    process.env.DOCKER_HOST = 'unix:///var/run/docker.sock';
    process.env.DATABASE_URL = 'postgresql://orbit:must-not-reach-child@127.0.0.1:5432/orbit';
    try {
      const adapter = new FaAdapter({ executable, outputMode: mode });
      const result = await executeAgent(adapter, { cwd: directory, prompt: 'refined story', timeoutMs: 5_000 });

      expect(result.exitCode).toBe(0);
      expect(result.records).toEqual([{ type: 'done' }]);
      const captured = JSON.parse(await readFile(capture, 'utf8'));
      expect(captured).toMatchObject({
        args: ['--mode', mode, '--print', '--no-session', 'refined story'],
        secret: null,
        docker: null,
        database: null,
      });
      expect(captured.home.startsWith(directory)).toBe(true);
      expect(captured.tmpdir.startsWith(directory)).toBe(true);
    } finally {
      if (previous.secret === undefined) delete process.env.ORBIT_CONTRACT_SECRET;
      else process.env.ORBIT_CONTRACT_SECRET = previous.secret;
      if (previous.docker === undefined) delete process.env.DOCKER_HOST;
      else process.env.DOCKER_HOST = previous.docker;
      if (previous.database === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previous.database;
    }
  });

  it('survives malformed, oversized and post-terminal records without crashing', async () => {
    const { directory, executable } = await fixtureProgram(
      `console.log('x'.repeat(200));\nconsole.log(JSON.stringify({ type: 'done' }));\nconsole.log(JSON.stringify({ type: 'message', message: 'late' }));\nconsole.log('not-json');\nconsole.log(JSON.stringify({ type: 'file', paths: ['a.js'] }));`,
    );
    const result = await executeAgent(new FaAdapter({ executable }), { cwd: directory, prompt: 'refined story', timeoutMs: 5_000, maxLineBytes: 64 });

    expect(result.exitCode).toBe(0);
    expect(result.records).toEqual([{ type: 'done' }]);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining('JSONL_LINE_TOO_LARGE'),
        expect.stringContaining('AGENT_RECORD_AFTER_TERMINAL'),
        expect.stringContaining('Malformed JSON'),
      ]),
    );
  });

  it('enforces a hard file-size rlimit on the agent process', async () => {
    const { directory, executable } = await fixtureProgram(
      `import { writeFileSync } from 'node:fs';\ntry { writeFileSync('big.bin', 'x'.repeat(200_000)); console.log(JSON.stringify({ type: 'done', wrote: true })); } catch (error) { console.log(JSON.stringify({ type: 'message', message: String(error.code ?? error.message) })); }`,
    );
    const result = await executeAgent(new FaAdapter({ executable }), { cwd: directory, prompt: 'refined story', timeoutMs: 5_000, maxFileBytes: 1_024 });

    expect(JSON.stringify(result.records)).not.toContain('"wrote":true');
    expect(JSON.stringify(result)).toMatch(/(EFBIG|SIGXFSZ|exited with code)/);
  });
});
