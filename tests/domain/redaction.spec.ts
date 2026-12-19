import { describe, expect, it } from 'vitest';

import { redact, redactText } from '../../packages/core/src/redaction';

describe('redaction', () => {
  it('redacts configured values and common credentials recursively', () => {
    const syntheticToken = ['gho', 'abcdefghijklmnopqrstuvwxyz123456'].join('_');
    const input = {
      message: `token ${syntheticToken} and custom-value`,
      nested: ['password=hunter2', 42, true],
    };

    expect(redact(input, ['custom-value', 'hunter2'])).toEqual({
      message: 'token [REDACTED] and [REDACTED]',
      nested: ['password=[REDACTED]', 42, true],
    });
  });

  it('does not corrupt ordinary text', () => {
    expect(redactText('ordinary build output', ['unused-secret'])).toBe('ordinary build output');
  });
});
