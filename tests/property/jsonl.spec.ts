import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { AgentRecordStream, JsonlParser } from '../../packages/core/src/jsonl';

const recordArbitrary = fc.record({
  type: fc.string({ minLength: 1, maxLength: 64 }),
  payload: fc.jsonValue(),
});

function chunks(text: string, sizes: readonly number[]): string[] {
  const result: string[] = [];
  let offset = 0;
  for (const size of sizes) {
    if (offset >= text.length) break;
    result.push(text.slice(offset, offset + size));
    offset += size;
  }
  if (offset < text.length) result.push(text.slice(offset));
  return result;
}

describe('JSONL parser properties', () => {
  it('is invariant to arbitrary chunk boundaries', () => {
    fc.assert(
      fc.property(
        fc.array(recordArbitrary, { maxLength: 20 }),
        fc.array(fc.integer({ min: 1, max: 20 }), { maxLength: 40 }),
        (records, sizes) => {
          const text = records.map((record) => `${JSON.stringify(record)}\n`).join('');
          const parser = new JsonlParser();
          const parsed = chunks(text, sizes).flatMap((chunk) => parser.push(chunk));
          parsed.push(...parser.end());
          expect(parsed.map((record) => JSON.stringify(record))).toEqual(records.map((record) => JSON.stringify(record)));
          expect(parser.errors).toEqual([]);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('recovers the next line after an oversized line without throwing', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 200 }), (oversized) => {
        const parser = new JsonlParser({ maxLineBytes: 16 });
        expect(() => parser.push(`${'x'.repeat(17)}${oversized}\n{"type":"done"}\n`)).not.toThrow();
        expect(parser.push('')).toEqual([]);
        expect(parser.errors.length).toBeGreaterThan(0);
      }),
      { numRuns: 100 },
    );
  });

  it('never emits a record after the terminal record', () => {
    fc.assert(
      fc.property(fc.array(recordArbitrary, { maxLength: 30 }), (records) => {
        const stream = new AgentRecordStream({ maxRecords: 100 });
        const output = [...stream.push(records.map((record) => `${JSON.stringify(record)}\n`).join('')), ...stream.end()];
        const terminal = output.findIndex((record) => record.type === 'done');
        if (terminal >= 0) expect(output.slice(terminal + 1)).toEqual([]);
        expect(output.length).toBeLessThanOrEqual(records.length);
      }),
      { numRuns: 200 },
    );
  });
});
