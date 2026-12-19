import type { RunStatus } from '@orbit/contracts';

export const RUN_STATUSES = ['QUEUED', 'RUNNING', 'TESTING', 'AWAITING_APPROVAL', 'MERGING', 'MERGED', 'FAILED'] as const;

const transitions: Readonly<Record<RunStatus, readonly RunStatus[]>> = {
  QUEUED: ['RUNNING', 'FAILED'],
  RUNNING: ['TESTING', 'QUEUED', 'FAILED'],
  TESTING: ['AWAITING_APPROVAL', 'QUEUED', 'FAILED'],
  AWAITING_APPROVAL: ['MERGING', 'FAILED'],
  MERGING: ['MERGED', 'FAILED'],
  MERGED: [],
  FAILED: [],
};

export function canTransition(from: RunStatus, to: RunStatus): boolean {
  return transitions[from].includes(to);
}

export function assertTransition(from: RunStatus, to: RunStatus): void {
  if (!canTransition(from, to)) {
    throw new Error(`ILLEGAL_RUN_TRANSITION: ${from} -> ${to}`);
  }
}
