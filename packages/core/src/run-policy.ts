import type { RunStatus } from '@orbit/contracts';

export type GateStatus = 'pending' | 'passed' | 'failed';
export type ReviewStatus = 'pending' | 'approved' | 'rejected';

export interface QualityGate {
  id: string;
  status: GateStatus;
}

export interface HumanApproval {
  userId: string;
  approvedAt: string;
}

export interface RunApprovalState {
  status: RunStatus;
  gates: readonly QualityGate[];
  reviewStatus: ReviewStatus;
  humanApproval: HumanApproval | null;
}

export type MergeDecision = { allowed: true } | { allowed: false; reason: 'RUN_NOT_MERGEABLE' };

/**
 * The state a run must be in before a human approval can even be recorded:
 * mergeable status, at least one gate and every gate passed, review approved.
 */
export function mergeReadiness(state: Pick<RunApprovalState, 'status' | 'gates' | 'reviewStatus'>): 'RUN_NOT_MERGEABLE' | null {
  const allGatesPassed = state.gates.length > 0 && state.gates.every((gate) => gate.status === 'passed');
  const ready = state.status === 'AWAITING_APPROVAL'
    && allGatesPassed
    && state.reviewStatus === 'approved';
  return ready ? null : 'RUN_NOT_MERGEABLE';
}

export function canMerge(state: RunApprovalState): MergeDecision {
  return mergeReadiness(state) === null && state.humanApproval !== null
    ? { allowed: true }
    : { allowed: false, reason: 'RUN_NOT_MERGEABLE' };
}

export type MergeDenialReason = 'RUN_NOT_MERGEABLE' | 'STALE_APPROVAL' | 'STALE_DIFF';

/**
 * The exact-commit authorization used at the merge boundary. On top of
 * canMerge it proves the approval names the run commit and that the base the
 * diff was reviewed against has not moved. Anything unknown is denied.
 */
export interface MergeAuthorizationState extends RunApprovalState {
  commitSha: string | null;
  approvedCommitSha: string | null;
  baseCommitSha: string | null;
  currentBaseCommitSha: string | null;
}

export type MergeAuthorization = { allowed: true } | { allowed: false; reason: MergeDenialReason };

export function authorizeMerge(state: MergeAuthorizationState): MergeAuthorization {
  const decision = canMerge(state);
  if (!decision.allowed) return decision;
  if (!state.commitSha || state.approvedCommitSha !== state.commitSha) return { allowed: false, reason: 'STALE_APPROVAL' };
  if (!state.baseCommitSha || state.currentBaseCommitSha !== state.baseCommitSha) return { allowed: false, reason: 'STALE_DIFF' };
  return { allowed: true };
}
