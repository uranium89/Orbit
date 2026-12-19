import { describe, expect, it } from 'vitest';

import { canMerge, type RunApprovalState } from '../../apps/api/src/domain/run-policy';

const readyToMerge: RunApprovalState = {
  status: 'AWAITING_APPROVAL',
  gates: [
    { id: 'tests', status: 'passed' },
    { id: 'security', status: 'passed' },
  ],
  reviewStatus: 'approved',
  humanApproval: {
    userId: 'pm-1',
    approvedAt: '2026-01-01T00:00:00.000Z',
  },
};

describe('merge approval policy', () => {
  it('allows a run with passed gates, independent review, and human approval to merge', () => {
    expect(canMerge(readyToMerge)).toEqual({ allowed: true });
  });

  it.each([
    ['a failed quality gate', { ...readyToMerge, gates: [{ id: 'tests', status: 'failed' as const }] }],
    ['a pending independent review', { ...readyToMerge, reviewStatus: 'pending' as const }],
    ['missing human approval', { ...readyToMerge, humanApproval: null }],
    ['a run still executing', { ...readyToMerge, status: 'TESTING' as const }],
  ])('rejects merging with %s', (_reason, state) => {
    expect(canMerge(state)).toEqual({ allowed: false, reason: 'RUN_NOT_MERGEABLE' });
  });
});
