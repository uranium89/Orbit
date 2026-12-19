const tones: Record<string, string> = {
  QUEUED: 'neutral',
  RUNNING: 'active',
  TESTING: 'active',
  AWAITING_APPROVAL: 'attention',
  MERGING: 'active',
  MERGED: 'success',
  FAILED: 'danger',
  passed: 'success',
  failed: 'danger',
  pending: 'neutral',
  approved: 'success',
  rejected: 'danger',
};

export function StatusBadge({ status }: { status: string }) {
  const tone = tones[status] ?? 'neutral';
  return <span className={`badge badge-${tone}`}>{status.replaceAll('_', ' ').toLowerCase()}</span>;
}
