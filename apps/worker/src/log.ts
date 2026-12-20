import { formatOperationalLog, secretValuesFromEnvironment, type OperationalLevel } from '@orbit/core';

/**
 * One JSON object per line, with the same redaction as persisted run events.
 * Operational logs carry ids, states and counts, never story text or agent
 * payloads.
 */
export function workerLog(level: OperationalLevel, event: string, fields: Record<string, unknown> = {}): void {
  const line = formatOperationalLog({ level, event, service: 'orbit-worker', fields, secrets: secretValuesFromEnvironment() });
  if (level === 'error') console.error(line);
  else console.log(line);
}
