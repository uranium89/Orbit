import { describe, expect, it } from 'vitest';

import { authorizeMerge, canMerge, mergeReadiness, type MergeAuthorizationState, type RunApprovalState } from '../../packages/core/src/run-policy';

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
    [
      'one failed gate among passed gates',
      {
        ...readyToMerge,
        gates: [
          { id: 'tests', status: 'passed' as const },
          { id: 'security', status: 'failed' as const },
        ],
      },
    ],
    ['a pending independent review', { ...readyToMerge, reviewStatus: 'pending' as const }],
    ['missing human approval', { ...readyToMerge, humanApproval: null }],
    ['a run still executing', { ...readyToMerge, status: 'TESTING' as const }],
  ])('rejects merging with %s', (_reason, state) => {
    expect(canMerge(state)).toEqual({ allowed: false, reason: 'RUN_NOT_MERGEABLE' });
  });
});

const authorized: MergeAuthorizationState = {
  ...readyToMerge,
  commitSha: 'a'.repeat(40),
  approvedCommitSha: 'a'.repeat(40),
  baseCommitSha: 'b'.repeat(40),
  currentBaseCommitSha: 'b'.repeat(40),
};

describe('merge authorization freshness', () => {
  it('allows only the exact approved commit on the reviewed base', () => {
    expect(authorizeMerge(authorized)).toEqual({ allowed: true });
  });

  it.each([
    ['a stale approval for another commit', { ...authorized, approvedCommitSha: 'c'.repeat(40) }, 'STALE_APPROVAL'],
    ['a missing approved commit', { ...authorized, approvedCommitSha: null }, 'STALE_APPROVAL'],
    ['a base branch that moved after review', { ...authorized, currentBaseCommitSha: 'd'.repeat(40) }, 'STALE_DIFF'],
    ['a missing reviewed base commit', { ...authorized, baseCommitSha: null }, 'STALE_DIFF'],
  ] as [string, MergeAuthorizationState, string][])('denies %s', (_reason, state, expected) => {
    expect(authorizeMerge(state)).toEqual({ allowed: false, reason: expected });
  });

  it('returns the mergeability denial before checking commit freshness', () => {
    expect(authorizeMerge({ ...authorized, humanApproval: null })).toEqual({ allowed: false, reason: 'RUN_NOT_MERGEABLE' });
    expect(authorizeMerge({ ...authorized, gates: [{ id: 'tests', status: 'failed' }] })).toEqual({ allowed: false, reason: 'RUN_NOT_MERGEABLE' });
  });
});

describe('approval readiness', () => {
  it('requires a mergeable state with passed gates and approved review before human approval', () => {
    expect(mergeReadiness({ status: 'AWAITING_APPROVAL', gates: readyToMerge.gates, reviewStatus: 'approved' })).toBeNull();
    expect(mergeReadiness({ status: 'AWAITING_APPROVAL', gates: [{ id: 'tests', status: 'failed' }], reviewStatus: 'approved' })).toBe('RUN_NOT_MERGEABLE');
    expect(mergeReadiness({ status: 'AWAITING_APPROVAL', gates: [], reviewStatus: 'approved' })).toBe('RUN_NOT_MERGEABLE');
    expect(mergeReadiness({ status: 'AWAITING_APPROVAL', gates: readyToMerge.gates, reviewStatus: 'rejected' })).toBe('RUN_NOT_MERGEABLE');
    expect(mergeReadiness({ status: 'TESTING', gates: readyToMerge.gates, reviewStatus: 'approved' })).toBe('RUN_NOT_MERGEABLE');
  });
});
