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

export function canMerge(state: RunApprovalState): MergeDecision {
  const allGatesPassed = state.gates.length > 0 && state.gates.every((gate) => gate.status === 'passed');
  const mergeable = state.status === 'AWAITING_APPROVAL'
    && allGatesPassed
    && state.reviewStatus === 'approved'
    && state.humanApproval !== null;
  return mergeable ? { allowed: true } : { allowed: false, reason: 'RUN_NOT_MERGEABLE' };
}
