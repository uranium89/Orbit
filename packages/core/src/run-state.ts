import type { RunStatus } from '@orbit/contracts';

export const RUN_STATUSES = ['QUEUED', 'RUNNING', 'TESTING', 'AWAITING_APPROVAL', 'MERGING', 'MERGED', 'FAILED'] as const;

/**
 * The single source of truth for run lifecycle edges. Terminal statuses have no
 * outgoing edges: a run is never resurrected, it is dispatched again as a new run.
 */
export const RUN_TRANSITIONS: Readonly<Record<RunStatus, readonly RunStatus[]>> = {
  QUEUED: ['RUNNING', 'FAILED'],
  RUNNING: ['TESTING', 'QUEUED', 'FAILED'],
  TESTING: ['AWAITING_APPROVAL', 'QUEUED', 'FAILED'],
  AWAITING_APPROVAL: ['MERGING', 'FAILED'],
  MERGING: ['MERGED', 'FAILED'],
  MERGED: [],
  FAILED: [],
};

export const TERMINAL_RUN_STATUSES = ['MERGED', 'FAILED'] as const;

export type RunTransitionCause =
  | 'run.dispatched'
  | 'lease.claimed'
  | 'lease.expired'
  | 'gates.started'
  | 'gates.completed'
  | 'retry.scheduled'
  | 'attempts.exhausted'
  | 'merge.requested'
  | 'merge.completed'
  | 'merge.failed'
  | 'execution.failed';

export type RunActorType = 'user' | 'worker' | 'system';

/** Who or what caused a transition; persisted with every status change. */
export interface RunActor {
  type: RunActorType;
  id: string;
}

export function isTerminalRunStatus(status: RunStatus): boolean {
  return RUN_TRANSITIONS[status].length === 0;
}

export function canTransition(from: RunStatus, to: RunStatus): boolean {
  return RUN_TRANSITIONS[from].includes(to);
}

export function assertTransition(from: RunStatus, to: RunStatus): void {
  if (!canTransition(from, to)) {
    throw new Error(`ILLEGAL_RUN_TRANSITION: ${from} -> ${to}`);
  }
}

/**
 * The retry ceiling for a run: an execution may be retried while fewer than
 * maxAttempts executions have been leased, otherwise it ends in FAILED.
 * Shared by the worker failure path and the expired-lease reaper so both
 * paths agree on when a run is terminal.
 */
export function retryDecision(attempt: number, maxAttempts: number): 'QUEUED' | 'FAILED' {
  if (!Number.isInteger(attempt) || attempt < 0 || !Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new Error('INVALID_RETRY_BUDGET');
  }
  return attempt < maxAttempts ? 'QUEUED' : 'FAILED';
}
