import { describe, expect, it } from 'vitest';

import { reviewEvidence } from '../../packages/core/src/review';

describe('independent evidence review', () => {
  it('approves a safe diff only when every gate passed', () => {
    expect(reviewEvidence({ diff: 'diff --git a/agent.js b/agent.js\n+export const answer = 42;\n', gates: [{ id: 'tests', status: 'passed' }] })).toEqual({
      status: 'approved',
      summary: 'Diff and 1 quality gate passed independent policy review.',
    });
  });

  it('rejects failed gates and sensitive file changes', () => {
    expect(reviewEvidence({ diff: '+change', gates: [{ id: 'tests', status: 'failed' }] }).status).toBe('rejected');
    expect(reviewEvidence({ diff: 'diff --git a/.env b/.env\n+SECRET=value', gates: [{ id: 'tests', status: 'passed' }] }).status).toBe('rejected');
  });
});
