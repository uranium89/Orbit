import { describe, expect, it } from 'vitest';

import { assertTransition, canTransition, RUN_STATUSES } from '../../packages/core/src/run-state';

describe('run state machine', () => {
  it('follows the only legal happy path', () => {
    const path = ['QUEUED', 'RUNNING', 'TESTING', 'AWAITING_APPROVAL', 'MERGING', 'MERGED'] as const;
    for (let index = 1; index < path.length; index += 1) {
      expect(canTransition(path[index - 1]!, path[index]!)).toBe(true);
    }
  });

  it.each([
    ['QUEUED', 'AWAITING_APPROVAL'],
    ['RUNNING', 'MERGED'],
    ['AWAITING_APPROVAL', 'MERGED'],
    ['MERGED', 'RUNNING'],
    ['FAILED', 'QUEUED'],
    ['MERGING', 'AWAITING_APPROVAL'],
  ] as const)('rejects %s to %s', (from, to) => {
    expect(canTransition(from, to)).toBe(false);
    expect(() => assertTransition(from, to)).toThrowError('ILLEGAL_RUN_TRANSITION');
  });

  it('has no unknown states', () => {
    expect(RUN_STATUSES).toEqual(['QUEUED', 'RUNNING', 'TESTING', 'AWAITING_APPROVAL', 'MERGING', 'MERGED', 'FAILED']);
  });
});
