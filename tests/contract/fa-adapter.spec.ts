import { spawnSync } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { executeAgent, FaAdapter } from '../../apps/worker/src/agent';
import { findExecutable } from '../../apps/worker/src/isolation';

const installedFa = findExecutable('fa');

async function fixtureProgram(source: string): Promise<{ directory: string; executable: string }> {
  const directory = await mkdtemp(resolve(tmpdir(), 'orbit-fa-contract-'));
  const executable = resolve(directory, 'fa-fixture.mjs');
  await writeFile(executable, `#!/usr/bin/env node\n${source}\n`);
  await chmod(executable, 0o755);
  return { directory, executable };
}

describe('fa adapter contract', () => {
  it.each(['json', 'rpc'] as const)('constructs the installed fa --mode %s invocation without model access', async (mode) => {
    const { directory, executable } = await fixtureProgram('');
    const capture = resolve(directory, 'arguments.json');
    await writeFile(
      executable,
      `#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
let input = '';
let finished = false;
const finish = () => {
  if (finished) return;
  finished = true;
  writeFileSync(${JSON.stringify(capture)}, JSON.stringify({ args: process.argv.slice(2), stdin: input, secret: process.env.ORBIT_CONTRACT_SECRET ?? null, docker: process.env.DOCKER_HOST ?? null, database: process.env.DATABASE_URL ?? null, home: process.env.HOME, tmpdir: process.env.TMPDIR }));
  console.log(JSON.stringify({ type: 'agent_settled' }));
};
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { input += chunk; if (input.includes('\\n')) finish(); });
process.stdin.on('end', finish);
setTimeout(finish, 300);
`,
    );
    await chmod(executable, 0o755);
    const previous = { secret: process.env.ORBIT_CONTRACT_SECRET, docker: process.env.DOCKER_HOST, database: process.env.DATABASE_URL };
    process.env.ORBIT_CONTRACT_SECRET = 'must-not-reach-child';
    process.env.DOCKER_HOST = 'unix:///var/run/docker.sock';
    process.env.DATABASE_URL = 'postgresql://orbit:must-not-reach-child@127.0.0.1:5432/orbit';
    try {
      const adapter = new FaAdapter({ executable, outputMode: mode, provider: 'fixture', model: 'fixture/model', allowAmbientAuth: true });
      const result = await executeAgent(adapter, { cwd: directory, prompt: 'refined story', timeoutMs: 5_000 });

      expect(result.exitCode).toBe(0);
      expect(result.records).toEqual([{ type: 'agent_settled' }]);
      const captured = JSON.parse(await readFile(capture, 'utf8'));
      expect(captured).toMatchObject({
        args:
          mode === 'json'
            ? ['--mode', 'json', '--print', '--no-session', '--provider', 'fixture', '--model', 'fixture/model', 'refined story']
            : ['--mode', 'rpc', '--no-session', '--provider', 'fixture', '--model', 'fixture/model'],
        secret: null,
        docker: null,
        database: null,
      });
      expect(captured.stdin).toBe(mode === 'rpc' ? `${JSON.stringify({ type: 'prompt', message: 'refined story' })}\n` : '');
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

  it('forwards only an explicitly named provider credential to fa', async () => {
    const { directory, executable } = await fixtureProgram('');
    const capture = resolve(directory, 'credential.json');
    await writeFile(
      executable,
      `#!/usr/bin/env node\nimport { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(capture)}, JSON.stringify({ credential: process.env.ORBIT_CONTRACT_SECRET ?? null, other: process.env.OTHER_SECRET ?? null }));\nconsole.log(JSON.stringify({ type: 'agent_settled' }));\n`,
    );
    await chmod(executable, 0o755);
    const adapter = new FaAdapter({
      executable,
      model: 'fixture/model',
      credentialEnv: ['ORBIT_CONTRACT_SECRET'],
      env: { PATH: process.env.PATH, ORBIT_CONTRACT_SECRET: 'explicit-credential', OTHER_SECRET: 'not-listed' },
    });
    const previous = { secret: process.env.ORBIT_CONTRACT_SECRET, other: process.env.OTHER_SECRET };
    process.env.ORBIT_CONTRACT_SECRET = 'explicit-credential';
    process.env.OTHER_SECRET = 'not-listed';
    try {
      await executeAgent(adapter, { cwd: directory, prompt: 'refined story', timeoutMs: 5_000 });
      expect(JSON.parse(await readFile(capture, 'utf8'))).toEqual({ credential: 'explicit-credential', other: null });
    } finally {
      if (previous.secret === undefined) delete process.env.ORBIT_CONTRACT_SECRET;
      else process.env.ORBIT_CONTRACT_SECRET = previous.secret;
      if (previous.other === undefined) delete process.env.OTHER_SECRET;
      else process.env.OTHER_SECRET = previous.other;
    }
  });

  it('fails before spawning when a named credential is missing', async () => {
    const { directory, executable } = await fixtureProgram('');
    const marker = resolve(directory, 'spawned');
    await writeFile(executable, `#!/usr/bin/env node\nimport { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'spawned');\n`);
    await chmod(executable, 0o755);
    const adapter = new FaAdapter({
      executable,
      model: 'fixture/model',
      credentialEnv: ['ORBIT_CONTRACT_SECRET'],
      env: { PATH: process.env.PATH, ORBIT_CONTRACT_SECRET: '' },
    });

    await expect(executeAgent(adapter, { cwd: directory, prompt: 'refined story', timeoutMs: 5_000 })).rejects.toThrow(
      /FA_CREDENTIAL_MISSING: ORBIT_CONTRACT_SECRET/,
    );
    expect(existsSync(marker)).toBe(false);
  });

  it('preflights with actionable errors and never a credential value', async () => {
    const { directory, executable } = await fixtureProgram('');
    const secret = 'must-not-appear';
    const env = { PATH: '', ORBIT_CONTRACT_SECRET: secret };
    const messages: string[] = [];
    const preflightError = (adapter: FaAdapter): string => {
      try {
        adapter.preflight();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        messages.push(message);
        return message;
      }
      throw new Error('preflight unexpectedly passed');
    };
    try {
      expect(preflightError(new FaAdapter({ executable: 'orbit-missing-fa', model: 'fixture/model', allowAmbientAuth: true, env }))).toMatch(
        /FA_EXECUTABLE_NOT_FOUND:.*ORBIT_FA_EXECUTABLE/,
      );
      expect(preflightError(new FaAdapter({ executable, allowAmbientAuth: true, env }))).toMatch(/FA_MODEL_MISSING:.*fa --list-models/);
      expect(preflightError(new FaAdapter({ executable, model: 'fixture/model', env }))).toMatch(/FA_CREDENTIALS_UNCONFIGURED:.*ORBIT_FA_CREDENTIAL_ENV/);
      expect(preflightError(new FaAdapter({ executable, model: 'fixture/model', credentialEnv: ['ORBIT_CONTRACT_SECRET'], env: { PATH: '' } }))).toMatch(
        /FA_CREDENTIAL_MISSING: ORBIT_CONTRACT_SECRET/,
      );
      expect(() => new FaAdapter({ executable, model: 'fixture/model', allowAmbientAuth: true, env }).preflight()).not.toThrow();
      expect(messages.join('\n')).not.toContain(secret);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('survives malformed, oversized and post-terminal records without crashing', async () => {
    const { directory, executable } = await fixtureProgram(
      `console.log('x'.repeat(200));\nconsole.log(JSON.stringify({ type: 'agent_settled' }));\nconsole.log(JSON.stringify({ type: 'message', message: 'late' }));\nconsole.log('not-json');\nconsole.log(JSON.stringify({ type: 'file', paths: ['a.js'] }));`,
    );
    const result = await executeAgent(new FaAdapter({ executable, model: 'fixture/model', allowAmbientAuth: true }), {
      cwd: directory,
      prompt: 'refined story',
      timeoutMs: 5_000,
      maxLineBytes: 64,
    });

    expect(result.exitCode).toBe(0);
    expect(result.records).toEqual([{ type: 'agent_settled' }]);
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
      `import { writeFileSync } from 'node:fs';\ntry { writeFileSync('big.bin', 'x'.repeat(200_000)); console.log(JSON.stringify({ type: 'agent_settled', wrote: true })); } catch (error) { console.log(JSON.stringify({ type: 'message', message: String(error.code ?? error.message) })); }`,
    );
    const result = await executeAgent(new FaAdapter({ executable, model: 'fixture/model', allowAmbientAuth: true }), {
      cwd: directory,
      prompt: 'refined story',
      timeoutMs: 5_000,
      maxFileBytes: 1_024,
    });

    expect(JSON.stringify(result.records)).not.toContain('"wrote":true');
    expect(JSON.stringify(result)).toMatch(/(EFBIG|SIGXFSZ|exited with code)/);
  });

  it.skipIf(!installedFa)(
    'matches the installed fa CLI json and rpc output modes without a model call',
    async () => {
      const directory = await mkdtemp(resolve(tmpdir(), 'orbit-fa-installed-'));
      const env = {
        PATH: process.env.PATH ?? '',
        HOME: directory,
        TMPDIR: directory,
        PI_CODING_AGENT_DIR: resolve(directory, 'agent'),
        CI: '1',
      };
      try {
        const version = spawnSync(installedFa!, ['--version'], { encoding: 'utf8', env, timeout: 15_000 });
        expect(version.status).toBe(0);
        expect(version.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);

        const json = spawnSync(installedFa!, ['--offline', '--mode', 'json', '--print', '--no-session', ''], { encoding: 'utf8', env, timeout: 15_000 });
        expect(json.status).toBe(0);
        const jsonRecords = json.stdout
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line) as Record<string, unknown>);
        expect(jsonRecords[0]).toMatchObject({ type: 'session' });
        expect(jsonRecords).toHaveLength(1);

        const rpc = spawnSync(installedFa!, ['--offline', '--mode', 'rpc', '--no-session'], { encoding: 'utf8', env, input: '', timeout: 15_000 });
        expect(rpc.status).toBe(0);
        for (const line of rpc.stdout.trim().split('\n').filter(Boolean)) {
          expect(typeof (JSON.parse(line) as Record<string, unknown>).type).toBe('string');
        }
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
    30_000,
  );
});
