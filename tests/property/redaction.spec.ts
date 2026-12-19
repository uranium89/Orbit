import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { redact, redactText } from '../../packages/core/src/redaction';

const structuralWords = new Set([
  'password',
  'passwd',
  'token',
  'secret',
  'api_key',
  'api-key',
  'authorization',
  'credential',
  'cookie',
  'postgres',
  'postgresql',
  'mysql',
  'mongodb',
  'redis',
  'amqp',
  'amqps',
  'bearer',
]);
const secretArbitrary = fc
  .string({ minLength: 4, maxLength: 24 })
  .filter((secret) => !'[REDACTED]'.includes(secret) && !structuralWords.has(secret.toLowerCase()));

describe('redaction properties', () => {
  it('is idempotent and removes every configured secret', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 200 }), fc.array(secretArbitrary, { maxLength: 5 }), (text, secrets) => {
        const once = redactText(text, secrets);
        expect(redactText(once, secrets)).toBe(once);
        for (const secret of secrets) expect(once.includes(secret)).toBe(false);
      }),
      { numRuns: 300 },
    );
  });

  it('preserves the shape of arbitrary JSON values while redacting leaves', () => {
    fc.assert(
      fc.property(fc.jsonValue(), fc.array(secretArbitrary, { maxLength: 3 }), (value, secrets) => {
        const output = redact(value, secrets);
        const shape = (input: unknown): unknown => {
          if (Array.isArray(input)) return input.map(shape);
          if (input !== null && typeof input === 'object') return Object.fromEntries(Object.entries(input).map(([key, entry]) => [key, shape(entry)]));
          return typeof input === 'string' ? 'string' : typeof input;
        };
        expect(shape(output)).toEqual(shape(value));
      }),
      { numRuns: 200 },
    );
  });

  it('redacts values under credential-looking keys even without a configured secret list', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 100 }), (value) => {
        const output = redact({ password: value, apiKey: value, authorization: value, harmless: value }) as Record<string, string>;
        expect(output.password).toBe('[REDACTED]');
        expect(output.apiKey).toBe('[REDACTED]');
        expect(output.authorization).toBe('[REDACTED]');
        expect(output.harmless).toBe(value);
      }),
      { numRuns: 100 },
    );
  });
});
