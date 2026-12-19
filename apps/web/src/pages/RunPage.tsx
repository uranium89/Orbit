import type { RunEventDto, RunTransitionDto } from '@orbit/contracts';
import { useState } from 'react';

import { api, errorMessage } from '../api';
import { DiffView } from '../components/DiffView';
import { EventTimeline } from '../components/EventTimeline';
import { StatusBadge } from '../components/StatusBadge';
import { formatDate, shortSha } from '../format';
import { useRunFeed, type ConnectionState } from '../use-run-feed';

const connectionLabels: Record<ConnectionState, string> = {
  connecting: 'Connecting to live updates…',
  live: 'Live updates on',
  reconnecting: 'Connection lost, retrying…',
  paused: 'Live updates paused',
  ended: 'Run finished, updates stopped',
};

function ConnectionStatus({ connection }: { connection: ConnectionState }) {
  return (
    <span className={`connection connection-${connection}`}>
      <span className="connection-dot" aria-hidden="true" />
      {connectionLabels[connection]}
    </span>
  );
}

function transitionSummary(transition: RunTransitionDto): string {
  const detail = transition.detail;
  if (typeof detail.message === 'string' && detail.message) return detail.message;
  if (typeof detail.reason === 'string' && detail.reason) return detail.reason;
  return `${transition.actorType} ${transition.actorId.slice(0, 8)}`;
}

function retryEvent(events: RunEventDto[]): RunEventDto | undefined {
  return [...events].reverse().find((event) => event.type === 'run.retry' || event.type === 'run.failed');
}

export function RunPage({ runId, currentUserId }: { runId: string; currentUserId: string }) {
  const feed = useRunFeed(runId);
  const [pending, setPending] = useState<'approve' | 'merge' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [mergeAcknowledged, setMergeAcknowledged] = useState(false);

  const run = feed.run;
  const evidence = feed.evidence;

  async function act(kind: 'approve' | 'merge'): Promise<void> {
    if (!run?.commitSha) return;
    setPending(kind);
    setActionError(null);
    try {
      if (kind === 'approve') await api.approve(runId, run.commitSha);
      else await api.merge(runId, run.commitSha);
      setMergeAcknowledged(false);
      feed.refresh();
    } catch (cause) {
      setActionError(errorMessage(cause));
      feed.refresh();
    } finally {
      setPending(null);
    }
  }

  if (!run) {
    return (
      <section aria-labelledby="run-title">
        <h1 id="run-title">Run</h1>
        {feed.accessDenied ? (
          <div className="panel">
            <h2>You do not have access to this run</h2>
            <p className="muted">Ask a project owner for access, or open a project you belong to.</p>
            <a href="#/projects">Back to projects</a>
          </div>
        ) : feed.error ? (
          <div className="panel">
            <p className="form-error" role="alert">
              {feed.error}
            </p>
            <button className="secondary" onClick={feed.refresh}>
              Try again
            </button>
          </div>
        ) : (
          <p className="muted" role="status">
            Loading run evidence…
          </p>
        )}
      </section>
    );
  }

  const gatesPassed = evidence !== null && evidence.gates.length > 0 && evidence.gates.every((gate) => gate.status === 'passed');
  const reviewApproved = run.reviewStatus === 'approved';
  const awaiting = run.status === 'AWAITING_APPROVAL';
  const approvedByMe = run.humanApproval?.userId === currentUserId;
  const canApprove = awaiting && gatesPassed && reviewApproved && !run.humanApproval && Boolean(run.commitSha);
  const canMerge = awaiting && gatesPassed && reviewApproved && approvedByMe && Boolean(run.commitSha);

  const approvalBlockers: string[] = [];
  if (!awaiting) approvalBlockers.push(`The run is ${run.status.replaceAll('_', ' ').toLowerCase()}; approval opens at awaiting approval.`);
  if (!gatesPassed) approvalBlockers.push('Every quality gate must pass first.');
  if (!reviewApproved) approvalBlockers.push('Independent review must approve first.');
  if (!run.commitSha) approvalBlockers.push('No exact proposed commit is recorded yet.');
  if (run.humanApproval) approvalBlockers.push('A human approval is already recorded for this run.');

  const mergeBlockers: string[] = [];
  if (!run.humanApproval) mergeBlockers.push('Record a human approval first.');
  else if (!approvedByMe) mergeBlockers.push('Only the user who approved this commit can merge it.');
  if (!awaiting) mergeBlockers.push('The run is not awaiting approval.');
  if (!run.commitSha) mergeBlockers.push('No exact proposed commit is recorded yet.');

  const retry = retryEvent(feed.events);
  const lastStatus = `${run.status.replaceAll('_', ' ')} · attempt ${run.attempt} of ${run.maxAttempts}`;

  return (
    <section aria-labelledby="run-title">
      <header className="page-head">
        <a className="back-link" href={`#/projects/${run.projectId}`}>
          Back to project
        </a>
        <h1 id="run-title">
          Run <span className="mono">{run.id.slice(0, 8)}</span>
        </h1>
        <p className="run-meta">
          <StatusBadge status={run.status} />
          <span className="muted">{run.branchName}</span>
          <span className="muted">
            attempt {run.attempt} of {run.maxAttempts}
          </span>
          <span className="muted">updated {formatDate(run.updatedAt)}</span>
          <ConnectionStatus connection={feed.connection} />
        </p>
        <p className="sr-only" role="status" aria-live="polite">
          {lastStatus}
        </p>
      </header>

      {feed.connection === 'reconnecting' && (
        <div className="panel">
          <p className="form-error" role="alert">
            Live updates are reconnecting: {feed.error ?? 'the API did not answer.'} The last known state stays visible.
          </p>
          <button className="secondary" onClick={feed.refresh}>
            Retry now
          </button>
        </div>
      )}
      {feed.accessDenied && (
        <p className="form-error" role="alert">
          This run is no longer available to your account. <a href="#/projects">Back to projects</a>
        </p>
      )}
      {actionError && (
        <p className="form-error" role="alert">
          {actionError}
        </p>
      )}
      {run.error && (
        <p className="form-error" role="alert">
          Run error: {run.error}
        </p>
      )}

      {(retry || run.attempt > 1) && (
        <p className="notice">
          {run.status === 'FAILED' ? 'Retries are exhausted for this run.' : 'This run was retried.'} Attempt {run.attempt} of {run.maxAttempts}.
          {retry?.payload.message ? ` ${String(retry.payload.message)}` : ''}
        </p>
      )}

      <section className="panel" aria-labelledby="merge-title">
        <h2 id="merge-title">Approval and merge</h2>
        <dl className="evidence-facts">
          <div>
            <dt>Proposed commit</dt>
            <dd className="mono" title={run.commitSha ?? undefined}>
              {shortSha(run.commitSha)}
            </dd>
          </div>
          <div>
            <dt>Reviewed base</dt>
            <dd className="mono" title={run.baseCommitSha ?? undefined}>
              {shortSha(run.baseCommitSha)}
            </dd>
          </div>
          <div>
            <dt>Merged commit</dt>
            <dd className="mono" title={run.mergedCommitSha ?? undefined}>
              {shortSha(run.mergedCommitSha)}
            </dd>
          </div>
          <div>
            <dt>Quality gates</dt>
            <dd>{gatesPassed ? 'all passed' : 'not all passed'}</dd>
          </div>
          <div>
            <dt>Independent review</dt>
            <dd>{run.reviewStatus}</dd>
          </div>
          <div>
            <dt>Human approval</dt>
            <dd>{run.humanApproval ? `${run.humanApproval.userId.slice(0, 8)} at ${formatDate(run.humanApproval.approvedAt)}` : 'none yet'}</dd>
          </div>
        </dl>

        <div className="notice">
          <strong>What approval does:</strong> it records your user id against exactly commit {shortSha(run.commitSha)}. It does not merge or push anything.{' '}
          <strong>What merge does:</strong> it is a separate action available only to the approving user, re-checks the reviewed base and the proposed commit,
          then pushes that exact commit to the project default branch. If the branch or base changed, the approval is stale and the merge is refused. Review the
          exact diff below first.
        </div>

        {(approvalBlockers.length > 0 || mergeBlockers.length > 0) && (
          <ul className="blockers" id="approval-blockers">
            {[...new Set([...approvalBlockers, ...mergeBlockers])].map((blocker) => (
              <li key={blocker}>{blocker}</li>
            ))}
          </ul>
        )}

        <div className="actions">
          <button className="primary" onClick={() => void act('approve')} disabled={!canApprove || pending !== null} aria-describedby="approval-blockers">
            {pending === 'approve' ? 'Recording approval…' : `Approve commit ${shortSha(run.commitSha)}`}
          </button>
          {approvedByMe && (
            <button className="primary" onClick={() => void act('merge')} disabled={!canMerge || !mergeAcknowledged || pending !== null}>
              {pending === 'merge' ? 'Merging…' : 'Merge and push approved commit'}
            </button>
          )}
        </div>

        {approvedByMe && canMerge && (
          <label className="confirm">
            <input type="checkbox" checked={mergeAcknowledged} onChange={(event) => setMergeAcknowledged(event.target.checked)} />
            <span>I understand merging pushes this exact commit to the project default branch and cannot be undone from Orbit.</span>
          </label>
        )}
      </section>

      <section className="panel" aria-labelledby="gates-title">
        <h2 id="gates-title">Quality gates</h2>
        {evidence === null || evidence.gates.length === 0 ? (
          <p className="muted">No gate results have been recorded yet.</p>
        ) : (
          <ul className="gate-list">
            {evidence.gates.map((gate) => (
              <li key={gate.id}>
                <div className="gate-head">
                  <span className="mono">{gate.id}</span>
                  <StatusBadge status={gate.status} />
                </div>
                <pre className="payload">{gate.output || 'No output.'}</pre>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel" aria-labelledby="review-title">
        <h2 id="review-title">Review evidence</h2>
        <p>
          <StatusBadge status={evidence?.review.status ?? run.reviewStatus} />{' '}
          <span className="muted">by {evidence?.review.reviewer ?? 'orbit-independent-reviewer-v1'}</span>
        </p>
        <p>{evidence?.review.summary || 'No review summary recorded.'}</p>
      </section>

      <section className="panel" aria-labelledby="diff-title">
        <h2 id="diff-title">Exact proposed diff</h2>
        <p className="muted mono">{evidence?.diffStat || 'No diff stat captured.'}</p>
        <DiffView diff={evidence?.diff ?? ''} />
      </section>

      <section className="panel" aria-labelledby="transitions-title">
        <h2 id="transitions-title">Run history</h2>
        {feed.transitions.length === 0 ? (
          <p className="muted">No status transitions have been recorded yet.</p>
        ) : (
          <ol className="transition-list">
            {feed.transitions.map((transition, index) => (
              <li key={`${transition.createdAt}-${index}`}>
                <div className="gate-head">
                  <span>
                    <span className="muted">{transition.fromStatus ?? 'start'}</span>
                    {' → '}
                    <strong>{transition.toStatus}</strong>
                  </span>
                  <span className="muted">{formatDate(transition.createdAt)}</span>
                </div>
                <p className="muted">
                  {transition.cause} · attempt {transition.attempt} · {transitionSummary(transition)}
                </p>
              </li>
            ))}
          </ol>
        )}
      </section>

      <EventTimeline events={feed.events} />
    </section>
  );
}
