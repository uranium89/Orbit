import { Badge, type BadgeProps } from './ui/badge.tsx';

/**
 * One place that maps Orbit statuses onto badge tones. The `badge` class is the
 * stable hook used by browser tests and the release evidence.
 */
const tones: Record<string, NonNullable<BadgeProps['variant']>> = {
  QUEUED: 'neutral',
  RUNNING: 'progress',
  TESTING: 'progress',
  AWAITING_APPROVAL: 'warning',
  MERGING: 'progress',
  MERGED: 'success',
  FAILED: 'danger',
  passed: 'success',
  failed: 'danger',
  pending: 'neutral',
  approved: 'success',
  rejected: 'danger',
};

export function StatusBadge({ status }: { status: string }) {
  return (
    <Badge variant={tones[status] ?? 'neutral'} className="badge capitalize" data-status={status}>
      {status.replaceAll('_', ' ').toLowerCase()}
    </Badge>
  );
}
