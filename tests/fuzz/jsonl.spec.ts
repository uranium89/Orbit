import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { AgentRecordStream, JsonlParser } from '../../packages/core/src/jsonl';

describe('JSONL parser fuzzing (seed corpus + generated chunks, time-boxed)', () => {
  it('never throws for arbitrary chunk sequences and keeps errors bounded', { timeout: 5000 }, () => {
    fc.assert(
      fc.property(fc.array(fc.string({ maxLength: 200 }), { maxLength: 40 }), (chunks) => {
        const parser = new JsonlParser({ maxLineBytes: 256, maxErrors: 20 });
        expect(() => {
          for (const chunk of chunks) parser.push(chunk);
          parser.end();
        }).not.toThrow();
        expect(parser.errors.length).toBeLessThanOrEqual(20);
        return true;
      }),
      { seed: 20_250_505, numRuns: 300, interruptAfterTimeLimit: 5000 },
    );
  });

  it('never throws for arbitrary chunks through the agent record stream', { timeout: 5000 }, () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.oneof(
            fc.string({ maxLength: 120 }),
            fc.jsonValue().map((value) => `${JSON.stringify(value)}\n`),
          ),
          { maxLength: 40 },
        ),
        (chunks) => {
          const stream = new AgentRecordStream({ maxLineBytes: 256, maxRecordBytes: 512, maxErrors: 20, maxRecords: 50 });
          expect(() => {
            for (const chunk of chunks) stream.push(chunk);
            stream.end();
          }).not.toThrow();
          expect(stream.errors.length).toBeLessThanOrEqual(20);
          return true;
        },
      ),
      { seed: 20_250_506, numRuns: 300, interruptAfterTimeLimit: 5000 },
    );
  });
});
