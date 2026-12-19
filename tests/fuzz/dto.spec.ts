import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { projectRequestSchema, storyRequestSchema } from '../../packages/contracts/src/dtos';

const projectSeedCorpus: unknown[] = [
  { name: 'Orbit' },
  { name: '  padded  ' },
  { name: '' },
  { name: 'x' },
  { name: 'x'.repeat(81) },
  { name: 42 },
  { name: null },
  { name: 'Orbit', repositoryPath: '/etc/passwd' },
  [],
  null,
  'project',
];

const storySeedCorpus: unknown[] = [
  { title: 'Valid title', description: 'A valid description.', acceptanceCriteria: 'It works.' },
  { title: '  trimmed  ', description: '  A valid description.  ', acceptanceCriteria: 'It works.' },
  { title: 'ab', description: 'short', acceptanceCriteria: '' },
  { title: 'x'.repeat(161), description: 'A valid description.', acceptanceCriteria: 'It works.' },
  { title: 'Valid title', description: 'A valid description.' },
  { title: 'Valid title', description: 'A valid description.', acceptanceCriteria: 'It works.', projectId: 'swap' },
  { title: 1, description: [], acceptanceCriteria: {} },
  undefined,
];

function assertProjectInput(value: unknown): void {
  const result = projectRequestSchema.safeParse(value);
  if (result.success) {
    expect(result.data.name).toBe(result.data.name.trim());
    expect(result.data.name.length).toBeGreaterThanOrEqual(2);
    expect(result.data.name.length).toBeLessThanOrEqual(80);
    expect(Object.keys(result.data)).toEqual(['name']);
  }
}

function assertStoryInput(value: unknown): void {
  const result = storyRequestSchema.safeParse(value);
  if (result.success) {
    expect(result.data.title).toBe(result.data.title.trim());
    expect(result.data.title.length).toBeGreaterThanOrEqual(3);
    expect(result.data.title.length).toBeLessThanOrEqual(160);
    expect(result.data.description.length).toBeGreaterThanOrEqual(10);
    expect(result.data.description.length).toBeLessThanOrEqual(10_000);
    expect(result.data.acceptanceCriteria.length).toBeGreaterThanOrEqual(3);
    expect(result.data.acceptanceCriteria.length).toBeLessThanOrEqual(10_000);
    expect(Object.keys(result.data).sort()).toEqual(['acceptanceCriteria', 'description', 'title']);
  }
}

describe('request DTO fuzzing (seed corpus + generated inputs, time-boxed)', () => {
  it('project request validation never throws and keeps documented bounds', { timeout: 5000 }, () => {
    for (const seed of projectSeedCorpus) assertProjectInput(seed);
    fc.assert(
      fc.property(fc.oneof(fc.jsonValue(), fc.string(), fc.record({ name: fc.string() })), (value) => {
        assertProjectInput(value);
        return true;
      }),
      { seed: 20_250_503, numRuns: 250, interruptAfterTimeLimit: 5000 },
    );
  });

  it('story request validation never throws and keeps documented bounds', { timeout: 5000 }, () => {
    for (const seed of storySeedCorpus) assertStoryInput(seed);
    fc.assert(
      fc.property(
        fc.oneof(
          fc.jsonValue(),
          fc.record({ title: fc.string(), description: fc.string(), acceptanceCriteria: fc.string() }),
          fc.record({ title: fc.string(), description: fc.string(), acceptanceCriteria: fc.string(), extra: fc.jsonValue() }),
        ),
        (value) => {
          assertStoryInput(value);
          return true;
        },
      ),
      { seed: 20_250_504, numRuns: 250, interruptAfterTimeLimit: 5000 },
    );
  });
});
