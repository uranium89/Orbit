import { readFile } from 'node:fs/promises';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { OrbitConfigError, parseOrbitConfig, safeParseOrbitConfig } from '../../packages/contracts/src/orbit-config';

const corpus = new URL('../fixtures/orbit-config/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('manifest.json', corpus), 'utf8')) as { valid: string[]; invalid: Record<string, string> };
const fixtureSources = await Promise.all([...manifest.valid, ...Object.keys(manifest.invalid)].map((name) => readFile(new URL(name, corpus), 'utf8')));

const seedCorpus: string[] = [
  ...fixtureSources,
  '',
  'null',
  '[]',
  'version: 1',
  'version: 1\ngates: &a [*a]',
  'version: 1\ngates:\n  - id: tests\n    command: node --test\n    timeoutMs: 300000',
  '---\nversion: 1\ngates:\n  - id: a\n    command: "\\u0000"\n',
  'version: 1\ngates:\n  - id: tests\n    command: node --test\n  - id: tests\n    command: node --test\n',
  'a: &a ["x"]\nb: &b [*a, *a, *a, *a, *a, *a, *a, *a, *a]\nc: &c [*b, *b, *b, *b, *b, *b, *b, *b, *b]\nd: &d [*c, *c, *c, *c, *c, *c, *c, *c, *c]\n',
  'version: !!binary aGVsbG8=\ngates: []',
];

function assertConfigSource(source: string): void {
  const result = safeParseOrbitConfig(source);
  if (result.ok) {
    expect(result.config.version).toBe(1);
    expect(result.config.gates.length).toBeGreaterThanOrEqual(1);
    expect(result.config.gates.length).toBeLessThanOrEqual(10);
    expect(new Set(result.config.gates.map((gate) => gate.id)).size).toBe(result.config.gates.length);
    for (const gate of result.config.gates) {
      expect(gate.timeoutMs).toBeGreaterThanOrEqual(1_000);
      expect(gate.timeoutMs).toBeLessThanOrEqual(300_000);
      expect(gate.command.length).toBeGreaterThanOrEqual(1);
      expect(gate.command.length).toBeLessThanOrEqual(500);
    }
    expect(() => parseOrbitConfig(source)).not.toThrow();
  } else {
    expect(result.error).toBeInstanceOf(OrbitConfigError);
    expect(['ORBIT_CONFIG_INVALID', 'ORBIT_CONFIG_TOO_LARGE']).toContain(result.error.code);
    expect(() => parseOrbitConfig(source)).toThrow(OrbitConfigError);
  }
}

describe('.orbit.yml parsing fuzzing (seed corpus + generated YAML-like input, time-boxed)', () => {
  it('never throws unexpected errors and preserves contract invariants', { timeout: 5000 }, () => {
    for (const seed of seedCorpus) assertConfigSource(seed);
    fc.assert(
      fc.property(
        fc.oneof(
          fc.string({ maxLength: 400 }),
          fc.array(fc.string({ maxLength: 40 }), { maxLength: 10 }).map((lines) => lines.join('\n')),
          fc
            .array(
              fc.constantFrom(
                'version: 1',
                'version: 2',
                'gates:',
                '  - id: tests',
                '    command: node --test',
                '    timeoutMs: 1000',
                '    timeoutMs: 999999',
                '- ',
                '&a ',
                '*a ',
                '!!binary',
                '\u0000',
              ),
              { maxLength: 12 },
            )
            .map((lines) => lines.join('\n')),
        ),
        (source) => {
          assertConfigSource(source);
          return true;
        },
      ),
      { seed: 20_250_505, numRuns: 300, interruptAfterTimeLimit: 5000 },
    );
  });

  it('rejects documents over the 64 KiB bound without parsing', { timeout: 5000 }, () => {
    const oversized = `version: 1\ngates:\n  - id: tests\n    command: node --test\n#${'x'.repeat(65_536)}`;
    const result = safeParseOrbitConfig(oversized);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('ORBIT_CONFIG_TOO_LARGE');
  });
});
