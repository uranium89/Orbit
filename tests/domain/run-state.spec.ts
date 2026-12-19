import { describe, expect, it } from 'vitest';

import type { RunStatus } from '../../packages/contracts/src/dtos';
import {
  assertTransition,
  canTransition,
  isTerminalRunStatus,
  retryDecision,
  RUN_STATUSES,
  RUN_TRANSITIONS,
  TERMINAL_RUN_STATUSES,
} from '../../packages/core/src/run-state';

const LEGAL_EDGES: readonly (readonly [RunStatus, RunStatus])[] = [
  ['QUEUED', 'RUNNING'],
  ['QUEUED', 'FAILED'],
  ['RUNNING', 'TESTING'],
  ['RUNNING', 'QUEUED'],
  ['RUNNING', 'FAILED'],
  ['TESTING', 'AWAITING_APPROVAL'],
  ['TESTING', 'QUEUED'],
  ['TESTING', 'FAILED'],
  ['AWAITING_APPROVAL', 'MERGING'],
  ['AWAITING_APPROVAL', 'FAILED'],
  ['MERGING', 'MERGED'],
  ['MERGING', 'FAILED'],
];

function legal(from: RunStatus, to: RunStatus): boolean {
  return LEGAL_EDGES.some(([edgeFrom, edgeTo]) => edgeFrom === from && edgeTo === to);
}

describe('run state machine', () => {
  it('follows the only legal happy path', () => {
    const path = ['QUEUED', 'RUNNING', 'TESTING', 'AWAITING_APPROVAL', 'MERGING', 'MERGED'] as const;
    for (let index = 1; index < path.length; index += 1) {
      expect(canTransition(path[index - 1]!, path[index]!)).toBe(true);
    }
    expect(isTerminalRunStatus('MERGED')).toBe(true);
  });

  it.each([
    ['QUEUED', 'AWAITING_APPROVAL'],
    ['RUNNING', 'MERGED'],
    ['AWAITING_APPROVAL', 'MERGED'],
    ['MERGED', 'RUNNING'],
    ['FAILED', 'QUEUED'],
    ['MERGING', 'AWAITING_APPROVAL'],
    ['RUNNING', 'RUNNING'],
    ['TESTING', 'TESTING'],
  ] as const)('rejects %s to %s', (from, to) => {
    expect(canTransition(from, to)).toBe(false);
    expect(() => assertTransition(from, to)).toThrowError('ILLEGAL_RUN_TRANSITION');
  });

  it('has no unknown states', () => {
    expect(RUN_STATUSES).toEqual(['QUEUED', 'RUNNING', 'TESTING', 'AWAITING_APPROVAL', 'MERGING', 'MERGED', 'FAILED']);
    expect(Object.keys(RUN_TRANSITIONS)).toEqual([...RUN_STATUSES]);
    for (const status of RUN_STATUSES) {
      for (const next of RUN_TRANSITIONS[status]) expect(RUN_STATUSES).toContain(next);
    }
  });

  it('accepts exactly the explicit legal edge set for every status pair', () => {
    for (const from of RUN_STATUSES) {
      for (const to of RUN_STATUSES) {
        expect(canTransition(from, to), `${from} -> ${to}`).toBe(legal(from, to));
      }
    }
    const declared = RUN_STATUSES.flatMap((from) => RUN_TRANSITIONS[from].map((to) => `${from}->${to}`)).sort();
    const expected = LEGAL_EDGES.map(([from, to]) => `${from}->${to}`).sort();
    expect(declared).toEqual(expected);
  });

  it('treats MERGED and FAILED as terminal and nothing else', () => {
    expect([...TERMINAL_RUN_STATUSES]).toEqual(['MERGED', 'FAILED']);
    for (const status of RUN_STATUSES) {
      expect(isTerminalRunStatus(status)).toBe(status === 'MERGED' || status === 'FAILED');
      if (isTerminalRunStatus(status)) expect(RUN_TRANSITIONS[status]).toHaveLength(0);
    }
  });
});

describe('retry ceiling', () => {
  it.each([
    [0, 2, 'QUEUED'],
    [1, 2, 'QUEUED'],
    [2, 2, 'FAILED'],
    [3, 2, 'FAILED'],
    [0, 1, 'QUEUED'],
    [1, 1, 'FAILED'],
  ] as const)('attempt %i of %i -> %s', (attempt, maxAttempts, expected) => {
    expect(retryDecision(attempt, maxAttempts)).toBe(expected);
  });

  it.each([
    [-1, 2],
    [1.5, 2],
    [0, 0],
    [0, -1],
  ] as const)('rejects attempt %s with maxAttempts %s', (attempt, maxAttempts) => {
    expect(() => retryDecision(attempt, maxAttempts)).toThrowError('INVALID_RETRY_BUDGET');
  });
});
