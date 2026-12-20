import type { AgentRecord } from '@orbit/contracts';

export type AgentFailureCategory = 'auth' | 'quota' | 'provider' | 'timeout' | 'configuration' | 'story' | 'unknown';

export interface AgentFailure {
  category: AgentFailureCategory;
  retryable: boolean;
  message: string;
}

const configurationPattern = /^(?:FA_(?:MODEL|CREDENTIAL|EXECUTABLE)|WORKSPACE_OUTSIDE_ROOT)|invalid worker configuration/i;
const authPattern =
  /no api key|api key[^\n]*(?:missing|invalid)|invalid api key|\b401\b|\b403\b|unauthorized|forbidden|authentication failed|not authenticated|credentials may have expired|permission denied|auth(?:entication)? error|signed out/i;
const quotaPattern = /\b402\b|\b429\b|quota|rate limit|too many requests|insufficient (?:quota|credit|balance)|billing|overloaded|\b529\b/i;
const timeoutPattern = /timed out|timeout|ETIMEDOUT|SIGKILL|killed after/i;
const storyPattern = /\bSTORY_NO_CHANGES\b|Agent produced no file changes/i;
const providerPattern = /\b5\d\d\b|ECONN|ENOTFOUND|EAI_AGAIN|network|fetch failed|socket hang up|provider request failed|model[^\n]*not found/i;

/**
 * Turns an execution error into a retry decision. Authentication and
 * configuration failures cannot succeed on a retry, so they end the run
 * immediately. Everything else keeps the existing retry ceiling, which always
 * converges on a terminal run.
 */
export function classifyAgentFailure(message: string): AgentFailure {
  const text = message.slice(0, 2_000);
  if (configurationPattern.test(text)) return { category: 'configuration', retryable: false, message: text };
  if (authPattern.test(text)) return { category: 'auth', retryable: false, message: text };
  if (quotaPattern.test(text)) return { category: 'quota', retryable: true, message: text };
  if (timeoutPattern.test(text)) return { category: 'timeout', retryable: true, message: text };
  // A no-op run means the story did not ask for a concrete change; replaying it
  // would burn the same vague run again, so it ends with an actionable error.
  if (storyPattern.test(text)) return { category: 'story', retryable: false, message: text };
  if (providerPattern.test(text)) return { category: 'provider', retryable: true, message: text };
  return { category: 'unknown', retryable: true, message: text };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Reads the fa session-event stream for a provider or authentication failure
 * that survived fa's own retries. A later successful assistant turn or retry
 * clears an earlier transient error, so only the final unresolved failure is
 * reported.
 */
export function providerFailureFromRecords(records: readonly AgentRecord[]): string | null {
  let failure: string | null = null;
  for (const record of records) {
    if (record.type === 'auto_retry_end') {
      if (record.success === true) failure = null;
      else if (record.success === false) failure = typeof record.finalError === 'string' ? record.finalError : 'Provider retry failed';
      continue;
    }
    if (record.type === 'message_end' && isRecord(record.message) && record.message.role === 'assistant') {
      const message = record.message;
      const errorMessage = typeof message.errorMessage === 'string' ? message.errorMessage : null;
      if (errorMessage || message.stopReason === 'error') failure = errorMessage ?? 'Provider returned an error';
      else if (message.stopReason === 'stop' || message.stopReason === 'toolUse' || message.stopReason === 'length') failure = null;
      continue;
    }
    if (record.type === 'agent_settled' && record.aborted === true && failure === null) failure = 'Agent aborted before completing the run';
  }
  return failure;
}
