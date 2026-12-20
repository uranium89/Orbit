import { describe, expect, it } from 'vitest';

import { classifyAgentFailure, providerFailureFromRecords, STORY_NO_CHANGES_MESSAGE } from '@orbit/core';

describe('agent failure classification', () => {
  it('treats missing credentials and configuration as terminal', () => {
    expect(classifyAgentFailure('FA_CREDENTIAL_MISSING: FPT_API_KEY is not set in the worker environment.')).toMatchObject({
      category: 'configuration',
      retryable: false,
    });
    expect(classifyAgentFailure('FA_MODEL_MISSING: ORBIT_FA_MODEL is not set.')).toMatchObject({
      category: 'configuration',
      retryable: false,
    });
  });

  it('treats provider authentication failures as terminal', () => {
    for (const message of ['No API key found for "opencode-go"', '401 Unauthorized: invalid api key', 'Authentication failed for "fpt"']) {
      expect(classifyAgentFailure(message)).toMatchObject({ category: 'auth', retryable: false });
    }
  });

  it('keeps quota, provider and timeout failures retryable', () => {
    expect(classifyAgentFailure('429 rate limit exceeded')).toMatchObject({ category: 'quota', retryable: true });
    expect(classifyAgentFailure('Provider request failed with HTTP 503')).toMatchObject({ category: 'provider', retryable: true });
    expect(classifyAgentFailure('Agent timed out after 120000ms')).toMatchObject({ category: 'timeout', retryable: true });
  });

  it('treats a no-op story as a terminal, actionable failure', () => {
    expect(classifyAgentFailure(STORY_NO_CHANGES_MESSAGE)).toMatchObject({ category: 'story', retryable: false });
    expect(classifyAgentFailure(STORY_NO_CHANGES_MESSAGE).message).toContain('STORY_NO_CHANGES');
  });

  it('keeps unknown execution failures retryable so the run reaches a terminal state', () => {
    expect(classifyAgentFailure('Agent exited with code 1')).toMatchObject({ category: 'unknown', retryable: true });
  });
});

describe('provider failure extraction from fa records', () => {
  it('reports an assistant error message that was not recovered by a retry', () => {
    expect(
      providerFailureFromRecords([
        { type: 'message_end', message: { role: 'assistant', stopReason: 'error', errorMessage: '401 invalid api key' } },
        { type: 'agent_settled', aborted: true },
      ]),
    ).toBe('401 invalid api key');
  });

  it('reports the final auto-retry error', () => {
    expect(providerFailureFromRecords([{ type: 'auto_retry_end', success: false, finalError: '529 overloaded' }])).toBe('529 overloaded');
  });

  it('clears an error that a later successful turn recovered from', () => {
    expect(
      providerFailureFromRecords([
        { type: 'message_end', message: { role: 'assistant', stopReason: 'error', errorMessage: '503 unavailable' } },
        { type: 'auto_retry_end', success: true, attempt: 2 },
        { type: 'message_end', message: { role: 'assistant', stopReason: 'stop' } },
      ]),
    ).toBeNull();
  });

  it('does not mistake normal records or tool errors for provider failures', () => {
    expect(
      providerFailureFromRecords([
        { type: 'message_end', message: { role: 'assistant', stopReason: 'toolUse' } },
        { type: 'tool_execution_end', toolName: 'bash', isError: true },
        { type: 'agent_settled', aborted: false },
      ]),
    ).toBeNull();
  });
});
