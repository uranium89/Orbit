import { agentRecordSchema, type AgentRecord } from '@orbit/contracts';

export class JsonlParser {
  readonly errors: string[] = [];
  private buffer = '';
  private line = 0;
  private readonly maxLineBytes: number;

  constructor(options: { maxLineBytes?: number } = {}) {
    this.maxLineBytes = options.maxLineBytes ?? 65_536;
  }

  push(chunk: string): AgentRecord[] {
    this.buffer += chunk;
    if (new TextEncoder().encode(this.buffer).byteLength > this.maxLineBytes && !this.buffer.includes('\n')) {
      throw new Error('JSONL_LINE_TOO_LARGE');
    }
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop() ?? '';
    return lines.flatMap((line) => this.parseLine(line));
  }

  end(): AgentRecord[] {
    const remaining = this.buffer;
    this.buffer = '';
    return remaining.trim() ? this.parseLine(remaining) : [];
  }

  private parseLine(source: string): AgentRecord[] {
    this.line += 1;
    if (new TextEncoder().encode(source).byteLength > this.maxLineBytes) {
      throw new Error('JSONL_LINE_TOO_LARGE');
    }
    if (!source.trim()) return [];
    try {
      const result = agentRecordSchema.safeParse(JSON.parse(source));
      if (!result.success) {
        this.errors.push(`Invalid agent record at line ${this.line}`);
        return [];
      }
      return [result.data];
    } catch {
      this.errors.push(`Malformed JSON at line ${this.line}`);
      return [];
    }
  }
}
