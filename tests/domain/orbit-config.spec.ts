import { describe, expect, it } from 'vitest';

import { parseOrbitConfig } from '../../packages/contracts/src/orbit-config';

describe('.orbit.yml contract', () => {
  it('parses bounded quality gates and applies a timeout default', () => {
    expect(parseOrbitConfig('version: 1\ngates:\n  - id: tests\n    command: node --test\n')).toEqual({
      version: 1,
      gates: [{ id: 'tests', command: 'node --test', timeoutMs: 30_000 }],
    });
  });

  it.each([
    'version: 2\ngates: []\n',
    'version: 1\ngates: []\n',
    'version: 1\ngates:\n  - id: ../bad\n    command: node --test\n',
    'version: 1\ngates:\n  - id: tests\n    command: ""\n',
  ])('rejects unsafe or invalid configuration', (source) => {
    expect(() => parseOrbitConfig(source)).toThrow();
  });
});
