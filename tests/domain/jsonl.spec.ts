import { describe, expect, it } from 'vitest';

import { AgentRecordStream, JsonlParser } from '../../packages/core/src/jsonl';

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

  it('fails closed on oversized lines without throwing and resynchronizes at the next newline', () => {
    const parser = new JsonlParser({ maxLineBytes: 16 });
    expect(parser.push('x'.repeat(17))).toEqual([]);
    expect(parser.errors).toEqual([expect.stringContaining('JSONL_LINE_TOO_LARGE')]);
    expect(parser.push('still-the-same-line\n{"type":"done"}\n')).toEqual([{ type: 'done' }]);
  });

  it('caps retained errors so a hostile stream cannot exhaust memory', () => {
    const parser = new JsonlParser({ maxErrors: 3 });
    parser.push(`${'not-json\n'.repeat(50)}`);
    expect(parser.errors).toHaveLength(3);
    expect(parser.errors.at(-1)).toContain('ERROR_LIMIT');
  });
});

describe('agent record stream', () => {
  it('stops accepting records after the terminal record', () => {
    const stream = new AgentRecordStream();
    expect(stream.push('{"type":"message","message":"working"}\n{"type":"done"}\n{"type":"message","message":"late"}\n')).toEqual([
      { type: 'message', message: 'working' },
      { type: 'done' },
    ]);
    expect(stream.errors).toEqual([expect.stringContaining('AGENT_RECORD_AFTER_TERMINAL')]);
  });

  it('rejects record types that cannot become safe event names', () => {
    const stream = new AgentRecordStream();
    expect(stream.push('{"type":"__proto__"}\n{"type":"ok-type"}\n')).toEqual([{ type: 'ok-type' }]);
    expect(stream.errors).toEqual([expect.stringContaining('AGENT_RECORD_TYPE_INVALID')]);
  });

  it('rejects records beyond the configured payload bound', () => {
    const stream = new AgentRecordStream({ maxRecordBytes: 64 });
    expect(stream.push(`${JSON.stringify({ type: 'message', message: 'x'.repeat(100) })}\n`)).toEqual([]);
    expect(stream.errors).toEqual([expect.stringContaining('AGENT_RECORD_TOO_LARGE')]);
  });
});
