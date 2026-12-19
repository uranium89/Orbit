import { agentRecordSchema, type AgentRecord } from '@orbit/contracts';

const encoder = new TextEncoder();

class BoundedErrors {
  readonly errors: string[] = [];
  private readonly max: number;
  private readonly limitMessage: string;
  private limitReported = false;

  constructor(max: number, limitMessage: string) {
    this.max = Math.max(1, max);
    this.limitMessage = limitMessage;
  }

  add(message: string): void {
    if (this.errors.length < this.max) {
      this.errors.push(message);
      return;
    }
    if (!this.limitReported) {
      this.errors[this.max - 1] = this.limitMessage;
      this.limitReported = true;
    }
  }
}

function byteLength(value: string): number {
  return encoder.encode(value).byteLength;
}

/**
 * Incremental newline-delimited JSON parser for untrusted agent output.
 * It never throws: malformed, invalid or oversized lines are reported in
 * `errors` and parsing resynchronizes on the next newline.
 */
export class JsonlParser {
  readonly errors: string[];
  private readonly collector: BoundedErrors;
  private buffer = '';
  private line = 0;
  private discarding = false;
  private readonly maxLineBytes: number;

  constructor(options: { maxLineBytes?: number; maxErrors?: number } = {}) {
    this.maxLineBytes = options.maxLineBytes ?? 65_536;
    this.collector = new BoundedErrors(options.maxErrors ?? 100, 'JSONL_ERROR_LIMIT_REACHED');
    this.errors = this.collector.errors;
  }

  push(chunk: string): AgentRecord[] {
    let text = chunk;
    if (this.discarding) {
      const newline = text.indexOf('\n');
      if (newline < 0) return [];
      text = text.slice(newline + 1);
      this.discarding = false;
    }
    this.buffer += text;
    if (!this.buffer.includes('\n') && byteLength(this.buffer) > this.maxLineBytes) {
      this.collector.add(`JSONL_LINE_TOO_LARGE at line ${this.line + 1}`);
      this.buffer = '';
      this.discarding = true;
      return [];
    }
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop() ?? '';
    return lines.flatMap((line) => this.parseLine(line));
  }

  end(): AgentRecord[] {
    if (this.discarding) {
      this.discarding = false;
      this.buffer = '';
      return [];
    }
    const remaining = this.buffer;
    this.buffer = '';
    return remaining.trim() ? this.parseLine(remaining) : [];
  }

  private parseLine(source: string): AgentRecord[] {
    this.line += 1;
    if (!source.trim()) return [];
    if (byteLength(source) > this.maxLineBytes) {
      this.collector.add(`JSONL_LINE_TOO_LARGE at line ${this.line}`);
      return [];
    }
    try {
      const result = agentRecordSchema.safeParse(JSON.parse(source));
      if (!result.success) {
        this.collector.add(`Invalid agent record at line ${this.line}`);
        return [];
      }
      return [result.data];
    } catch {
      this.collector.add(`Malformed JSON at line ${this.line}`);
      return [];
    }
  }
}

const safeRecordType = /^[A-Za-z][A-Za-z0-9._-]{0,63}$/;

/**
 * Ordering and size policy on top of the JSONL parser. A terminal record
 * closes the stream, so late records cannot be mistaken for new work, and
 * every record is bounded before it can reach persistence or display.
 */
export class AgentRecordStream {
  readonly errors: string[];
  private readonly collector: BoundedErrors;
  private readonly parser: JsonlParser;
  private readonly maxRecordBytes: number;
  private readonly maxRecords: number;
  private readonly terminalType: string;
  private count = 0;
  private terminal = false;
  private limited = false;

  constructor(options: { maxLineBytes?: number; maxRecordBytes?: number; maxErrors?: number; maxRecords?: number; terminalType?: string } = {}) {
    this.parser = new JsonlParser({ maxLineBytes: options.maxLineBytes ?? 65_536, maxErrors: options.maxErrors ?? 100 });
    this.collector = new BoundedErrors(options.maxErrors ?? 100, 'AGENT_ERROR_LIMIT_REACHED');
    this.errors = this.collector.errors;
    this.maxRecordBytes = options.maxRecordBytes ?? 65_536;
    this.maxRecords = options.maxRecords ?? 1_000;
    this.terminalType = options.terminalType ?? 'done';
  }

  get terminalSeen(): boolean {
    return this.terminal;
  }

  get limitReached(): boolean {
    return this.limited;
  }

  push(chunk: string): AgentRecord[] {
    return this.filter(this.parser.push(chunk));
  }

  end(): AgentRecord[] {
    return this.filter(this.parser.end());
  }

  private filter(records: AgentRecord[]): AgentRecord[] {
    const accepted: AgentRecord[] = [];
    for (const record of records) {
      this.drainParserErrors();
      if (this.count >= this.maxRecords) {
        this.limited = true;
        this.collector.add('AGENT_RECORD_LIMIT_REACHED');
        continue;
      }
      if (this.terminal) {
        this.collector.add(`AGENT_RECORD_AFTER_TERMINAL: ${record.type}`);
        continue;
      }
      if (!safeRecordType.test(record.type)) {
        this.collector.add(`AGENT_RECORD_TYPE_INVALID: ${record.type.slice(0, 64)}`);
        continue;
      }
      if (byteLength(JSON.stringify(record)) > this.maxRecordBytes) {
        this.collector.add(`AGENT_RECORD_TOO_LARGE: ${record.type}`);
        continue;
      }
      accepted.push(record);
      this.count += 1;
      if (record.type === this.terminalType) this.terminal = true;
    }
    this.drainParserErrors();
    return accepted;
  }

  private drainParserErrors(): void {
    for (const error of this.parser.errors.splice(0)) this.collector.add(error);
  }
}
