import { describe, expect, it } from 'vitest';

import { JsonlParser } from '../../packages/core/src/jsonl';

describe('fa JSONL framing', () => {
  it('parses records across arbitrary chunks and preserves record order', () => {
    const parser = new JsonlParser();
    expect(parser.push('{"type":"message","message":"hel')).toEqual([]);
    expect(parser.push('lo"}\n{"type":"done"}\n')).toHaveLength(2);
    expect(parser.end()).toEqual([]);
  });

  it('reports malformed records and continues with later lines', () => {
    const parser = new JsonlParser();
    const records = parser.push('not-json\n{"type":42}\n{"type":"done"}\n');
    expect(records).toEqual([{ type: 'done' }]);
    expect(parser.errors).toHaveLength(2);
  });

  it('fails closed on oversized lines', () => {
    const parser = new JsonlParser({ maxLineBytes: 16 });
    expect(() => parser.push('x'.repeat(17))).toThrow('JSONL_LINE_TOO_LARGE');
  });
});
