import type { EvidenceDto, RunDto, RunEventDto } from '@orbit/contracts';
import { useCallback, useEffect, useState } from 'react';

import { api, errorMessage } from '../api';
import { DiffView } from '../components/DiffView';
import { EventTimeline } from '../components/EventTimeline';
import { StatusBadge } from '../components/StatusBadge';
import { formatDate, shortSha } from '../format';

export function RunPage({ runId, currentUserId }: { runId: string; currentUserId: string }) {
  const [run, setRun] = useState<RunDto | null>(null);
  const [events, setEvents] = useState<RunEventDto[]>([]);
  const [evidence, setEvidence] = useState<EvidenceDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<'approve' | 'merge' | null>(null);

  const load = useCallback(async () => {
    try {
      const [runResult, eventResult, evidenceResult] = await Promise.all([
        api.run(runId),
        api.events(runId),
        api.evidence(runId),
      ]);
      setRun(runResult.run);
      setEvents(eventResult.events);
      setEvidence(evidenceResult.evidence);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }, [runId]);

  useEffect(() => {
    void load();
  }, [load]);

  const status = run?.status;
  useEffect(() => {
    if (!status || ['MERGED', 'FAILED'].includes(status)) return;
    const timer = setInterval(() => void load(), 3_000);
    return () => clearInterval(timer);
  }, [status, load]);

  async function act(kind: 'approve' | 'merge'): Promise<void> {
    if (!run?.commitSha) return;
    setPending(kind);
    setError(null);
    try {
      if (kind === 'approve') await api.approve(runId, run.commitSha);
      else await api.merge(runId, run.commitSha);
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
      await load();
    } finally {
      setPending(null);
    }
  }

  if (!run) {
    return (
      <section aria-labelledby="run-title">
        <h1 id="run-title">Run</h1>
        {error ? <p className="form-error" role="alert">{error}</p> : <p className="muted">Loading run evidence…</p>}
      </section>
    );
  }

  const gatesPassed = evidence !== null && evidence.gates.length > 0 && evidence.gates.every((gate) => gate.status === 'passed');
  const reviewApproved = run.reviewStatus === 'approved';
  const awaiting = run.status === 'AWAITING_APPROVAL';
  const approvedByMe = run.humanApproval?.userId === currentUserId;
  const canApprove = awaiting && gatesPassed && reviewApproved && !run.humanApproval && Boolean(run.commitSha);
  const canMerge = awaiting && gatesPassed && reviewApproved && approvedByMe && Boolean(run.commitSha);

  return (
    <section aria-labelledby="run-title">
      <header className="page-head">
        <a className="back-link" href={`#/projects/${run.projectId}`}>Back to project</a>
        <h1 id="run-title">Run <span className="mono">{run.id.slice(0, 8)}</span></h1>
        <p className="run-meta">
          <StatusBadge status={run.status} />
          <span className="muted">{run.branchName}</span>
          <span className="muted">updated {formatDate(run.updatedAt)}</span>
        </p>
      </header>

      {error && <p className="form-error" role="alert">{error}</p>}
      {run.error && <p className="form-error" role="alert">{run.error}</p>}

      <section className="panel" aria-labelledby="merge-title">
        <h2 id="merge-title">Approval and merge</h2>
        <dl className="evidence-facts">
          <div><dt>Proposed commit</dt><dd className="mono" title={run.commitSha ?? undefined}>{shortSha(run.commitSha)}</dd></div>
          <div><dt>Reviewed base</dt><dd className="mono" title={run.baseCommitSha ?? undefined}>{shortSha(run.baseCommitSha)}</dd></div>
          <div><dt>Merged commit</dt><dd className="mono" title={run.mergedCommitSha ?? undefined}>{shortSha(run.mergedCommitSha)}</dd></div>
          <div><dt>Quality gates</dt><dd>{gatesPassed ? 'all passed' : 'not all passed'}</dd></div>
          <div><dt>Independent review</dt><dd>{run.reviewStatus}</dd></div>
          <div><dt>Human approval</dt><dd>{run.humanApproval ? `${run.humanApproval.userId.slice(0, 8)} at ${formatDate(run.humanApproval.approvedAt)}` : 'none yet'}</dd></div>
        </dl>
        <p className="muted">Gates and review are necessary, never sufficient. Merging pushes exactly the proposed commit to the project default branch.</p>
        <div className="actions">
          <button className="primary" onClick={() => void act('approve')} disabled={!canApprove || pending !== null}>
            {pending === 'approve' ? 'Recording approval…' : 'Approve this exact commit'}
          </button>
          <button className="primary" onClick={() => void act('merge')} disabled={!canMerge || pending !== null}>
            {pending === 'merge' ? 'Merging…' : 'Merge and push approved commit'}
          </button>
        </div>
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
        <p><StatusBadge status={evidence?.review.status ?? run.reviewStatus} /> <span className="muted">by {evidence?.review.reviewer ?? 'orbit-independent-reviewer-v1'}</span></p>
        <p>{evidence?.review.summary || 'No review summary recorded.'}</p>
      </section>

      <section className="panel" aria-labelledby="diff-title">
        <h2 id="diff-title">Exact proposed diff</h2>
        <p className="muted mono">{evidence?.diffStat || 'No diff stat captured.'}</p>
        <DiffView diff={evidence?.diff ?? ''} />
      </section>

      <EventTimeline events={events} />
    </section>
  );
}
