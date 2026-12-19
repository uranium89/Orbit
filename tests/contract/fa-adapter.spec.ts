import { chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { executeAgent, FaAdapter } from '../../apps/worker/src/agent';

describe('fa adapter contract', () => {
  it.each(['json', 'rpc'] as const)('constructs real fa --mode %s invocation without model access', async (mode) => {
    const directory = await mkdtemp(resolve(tmpdir(), 'orbit-fa-contract-'));
    const executable = resolve(directory, 'fa-fixture.mjs');
    const capture = resolve(directory, 'arguments.json');
    await writeFile(executable, `#!/usr/bin/env node\nimport { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(capture)}, JSON.stringify({ args: process.argv.slice(2), secret: process.env.ORBIT_CONTRACT_SECRET ?? null }));\nconsole.log(JSON.stringify({ type: 'done' }));\n`);
    await chmod(executable, 0o755);
    process.env.ORBIT_CONTRACT_SECRET = 'must-not-reach-child';

    const adapter = new FaAdapter({ executable, outputMode: mode });
    const result = await executeAgent(adapter, { cwd: directory, prompt: 'refined story', timeoutMs: 5_000 });

    expect(result.exitCode).toBe(0);
    expect(result.records).toEqual([{ type: 'done' }]);
    expect(JSON.parse(await readFile(capture, 'utf8'))).toEqual({
      args: ['--mode', mode, '--print', '--no-session', 'refined story'],
      secret: null,
    });
    delete process.env.ORBIT_CONTRACT_SECRET;
  });
});
