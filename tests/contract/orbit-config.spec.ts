import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

import { OrbitConfigError, parseOrbitConfig, safeParseOrbitConfig } from '../../packages/contracts/src/orbit-config';

const corpus = new URL('../fixtures/orbit-config/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('manifest.json', corpus), 'utf8')) as {
  version: number;
  valid: string[];
  invalid: Record<string, string>;
};

describe('.orbit.yml versioned contract', () => {
  it('pins the fixture corpus to contract version 1', () => {
    expect(manifest.version).toBe(1);
    expect(manifest.valid.length).toBeGreaterThan(0);
    expect(Object.keys(manifest.invalid).length).toBeGreaterThan(0);
  });

  it.each(manifest.valid)('parses valid corpus file %s with safe defaults', async (name) => {
    const source = await readFile(new URL(name, corpus), 'utf8');
    expect(source).toMatch(/^version: 1$/m);
    const config = parseOrbitConfig(source);
    expect(config.version).toBe(1);
    expect(config.gates.length).toBeGreaterThanOrEqual(1);
    expect(config.gates.length).toBeLessThanOrEqual(10);
    expect(new Set(config.gates.map((gate) => gate.id)).size).toBe(config.gates.length);
    for (const gate of config.gates) {
      expect(gate.timeoutMs).toBeGreaterThanOrEqual(1_000);
      expect(gate.timeoutMs).toBeLessThanOrEqual(300_000);
      expect(gate.command).toBe(gate.command.trim());
    }
  });

  it.each(Object.entries(manifest.invalid))('rejects invalid corpus file %s with %s', async (name, code) => {
    const source = await readFile(new URL(name, corpus), 'utf8');
    const safe = safeParseOrbitConfig(source);
    expect(safe.ok).toBe(false);
    if (safe.ok) return;
    expect(safe.error).toBeInstanceOf(OrbitConfigError);
    expect(safe.error.code).toBe(code);
    expect(safe.error.issues.length).toBeGreaterThan(0);
    expect(() => parseOrbitConfig(source)).toThrow(OrbitConfigError);
  });

  it('rejects oversized documents before parsing', () => {
    const result = safeParseOrbitConfig(`version: 1\ngates: []\n#${'x'.repeat(65_536)}`);
    expect(result).toMatchObject({ ok: false, error: { code: 'ORBIT_CONFIG_TOO_LARGE' } });
  });

  it('never throws from the safe parser', () => {
    for (const source of ['', 'null', '[]', 'version: 1', '\u0000', 'gates: &a [*a]']) {
      expect(() => safeParseOrbitConfig(source)).not.toThrow();
    }
  });
});
