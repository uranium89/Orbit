import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { assertTransition, canTransition, isTerminalRunStatus, retryDecision, RUN_STATUSES, RUN_TRANSITIONS } from '../../packages/core/src/run-state';
import type { RunStatus } from '../../packages/contracts/src/dtos';

const statusArbitrary = fc.constantFrom<RunStatus>(...RUN_STATUSES);
const attemptArbitrary = fc.integer({ min: 0, max: 20 });
const maxAttemptsArbitrary = fc.integer({ min: 1, max: 10 });

describe('run state machine properties', () => {
  it('accepts exactly the declared transitions for every status pair', () => {
    fc.assert(
      fc.property(statusArbitrary, statusArbitrary, (from, to) => {
        const declared = RUN_TRANSITIONS[from].includes(to);
        expect(canTransition(from, to)).toBe(declared);
        if (declared) expect(() => assertTransition(from, to)).not.toThrow();
        else expect(() => assertTransition(from, to)).toThrowError('ILLEGAL_RUN_TRANSITION');
      }),
      { numRuns: 200 },
    );
  });

  it('never leaves a terminal status', () => {
    fc.assert(
      fc.property(statusArbitrary, (to) => {
        for (const terminal of RUN_STATUSES.filter(isTerminalRunStatus)) {
          expect(isTerminalRunStatus(terminal)).toBe(true);
          expect(canTransition(terminal, to)).toBe(false);
          expect(() => assertTransition(terminal, to)).toThrowError('ILLEGAL_RUN_TRANSITION');
        }
      }),
      { numRuns: 50 },
    );
  });

  it('has a legal edge out of every non-terminal status and reaches a terminal status', () => {
    for (const status of RUN_STATUSES) {
      if (isTerminalRunStatus(status)) {
        expect(RUN_TRANSITIONS[status]).toHaveLength(0);
        continue;
      }
      expect(RUN_TRANSITIONS[status].length).toBeGreaterThan(0);
      const queue: RunStatus[] = [status];
      const seen = new Set<RunStatus>(queue);
      let terminalReached = false;
      while (queue.length > 0) {
        const current = queue.shift()!;
        if (isTerminalRunStatus(current)) terminalReached = true;
        for (const next of RUN_TRANSITIONS[current]) {
          if (!seen.has(next)) {
            seen.add(next);
            queue.push(next);
          }
        }
      }
      expect(terminalReached).toBe(true);
    }
  });

  it('keeps every random walk inside the declared transition graph', () => {
    fc.assert(
      fc.property(fc.array(statusArbitrary, { minLength: 0, maxLength: 30 }), (requested) => {
        let current: RunStatus = 'QUEUED';
        for (const next of requested) {
          if (canTransition(current, next)) current = next;
        }
        expect(RUN_STATUSES).toContain(current);
        expect(RUN_TRANSITIONS[current].every((next) => RUN_STATUSES.includes(next))).toBe(true);
      }),
      { numRuns: 200 },
    );
  });
});

describe('retry ceiling properties', () => {
  it('requires a retry below the ceiling and fails at or above it', () => {
    fc.assert(
      fc.property(attemptArbitrary, maxAttemptsArbitrary, (attempt, maxAttempts) => {
        const decision = retryDecision(attempt, maxAttempts);
        expect(decision).toBe(attempt < maxAttempts ? 'QUEUED' : 'FAILED');
        expect(isTerminalRunStatus(decision === 'FAILED' ? 'FAILED' : 'RUNNING')).toBe(decision === 'FAILED');
      }),
      { numRuns: 200 },
    );
  });

  it('is monotonic in the attempt count: once terminal, always terminal', () => {
    fc.assert(
      fc.property(attemptArbitrary, attemptArbitrary, maxAttemptsArbitrary, (a, b, maxAttempts) => {
        const first = retryDecision(Math.min(a, b), maxAttempts);
        const second = retryDecision(Math.max(a, b), maxAttempts);
        if (first === 'FAILED') expect(second).toBe('FAILED');
      }),
      { numRuns: 200 },
    );
  });

  it('rejects nonsensical attempt budgets', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.integer({ max: -1 }),
          fc.integer({ min: 1 }).map((value) => value + 0.5),
        ),
        fc.integer({ max: 0 }),
        (attempt, maxAttempts) => {
          expect(() => retryDecision(attempt, 1)).toThrowError('INVALID_RETRY_BUDGET');
          expect(() => retryDecision(0, maxAttempts)).toThrowError('INVALID_RETRY_BUDGET');
        },
      ),
      { numRuns: 50 },
    );
  });
});
