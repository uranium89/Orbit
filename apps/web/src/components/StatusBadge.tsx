import { Tag } from 'antd';

/**
 * One place that maps Orbit statuses onto Ant Design Tag presets. The `badge`
 * class is the stable hook used by browser tests and the release evidence.
 */
const tones: Record<string, string> = {
  QUEUED: 'default',
  RUNNING: 'processing',
  TESTING: 'processing',
  AWAITING_APPROVAL: 'warning',
  MERGING: 'processing',
  MERGED: 'success',
  FAILED: 'error',
  passed: 'success',
  failed: 'error',
  pending: 'default',
  approved: 'success',
  rejected: 'error',
};

export function StatusBadge({ status }: { status: string }) {
  const tone = tones[status] ?? 'default';
  return (
    <Tag className="badge" color={tone}>
      {status.replaceAll('_', ' ').toLowerCase()}
    </Tag>
  );
}
