import type { RunEventDto, RunTransitionDto } from '@orbit/contracts';
import { AlertTriangle, Check, GitCommitHorizontal, History, RefreshCw, ShieldCheck, Stamp, X } from 'lucide-react';
import { useState } from 'react';

import { api, errorMessage } from '../api';
import { DiffView } from '../components/DiffView.tsx';
import { EventTimeline } from '../components/EventTimeline.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { StatTile } from '../components/PageHeader.tsx';
import { formatDate, shortSha } from '../format';
import { cn } from '../lib/utils.ts';
import { useRunFeed, type ConnectionState } from '../use-run-feed';
import { Alert, AlertDescription, AlertTitle } from '../components/ui/alert.tsx';
import { Badge } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card.tsx';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog.tsx';
import { Skeleton } from '../components/ui/skeleton.tsx';

const connectionLabels: Record<ConnectionState, string> = {
  connecting: 'Connecting to live updates…',
  live: 'Live updates on',
  reconnecting: 'Connection lost, retrying…',
  paused: 'Live updates paused',
  ended: 'Run finished, updates stopped',
};

const connectionTone: Record<ConnectionState, 'neutral' | 'progress' | 'success' | 'warning' | 'danger'> = {
  connecting: 'progress',
  live: 'success',
  reconnecting: 'warning',
  paused: 'neutral',
  ended: 'neutral',
};

function ConnectionStatus({ connection }: { connection: ConnectionState }) {
  return (
    <span className="connection inline-flex items-center gap-1.5 text-sm text-muted-foreground">
      <Badge variant={connectionTone[connection]} className="gap-1.5">
        <span aria-hidden className={cn('size-1.5 rounded-full', connection === 'live' ? 'bg-emerald-600 dark:bg-emerald-300' : 'bg-current')} />
        {connectionLabels[connection]}
      </Badge>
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

function ReadyStep({ done, active, label }: { done: boolean; active: boolean; label: string }) {
  return (
    <li className={cn('flex items-center gap-2 text-sm', done ? 'text-foreground' : active ? 'font-medium text-brand' : 'text-muted-foreground')}>
      <span
        aria-hidden
        className={cn(
          'grid size-4 shrink-0 place-items-center rounded-full border',
          done ? 'border-brand bg-brand text-brand-foreground' : active ? 'border-brand text-brand' : 'border-border',
        )}
      >
        {done ? <Check className="size-2.5" strokeWidth={3} /> : <span className="size-1.5 rounded-full bg-current" />}
      </span>
      {label}
    </li>
  );
}

export function RunPage({ runId, currentUserId }: { runId: string; currentUserId: string }) {
  const feed = useRunFeed(runId);
  const [pending, setPending] = useState<'approve' | 'merge' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [mergeAcknowledged, setMergeAcknowledged] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);

  const run = feed.run;
  const evidence = feed.evidence;

  async function act(kind: 'approve' | 'merge'): Promise<boolean> {
    if (!run?.commitSha) return false;
    setPending(kind);
    setActionError(null);
    try {
      if (kind === 'approve') await api.approve(runId, run.commitSha);
      else await api.merge(runId, run.commitSha);
      setMergeAcknowledged(false);
      feed.refresh();
      return true;
    } catch (cause) {
      setActionError(errorMessage(cause));
      feed.refresh();
      return false;
    } finally {
      setPending(null);
    }
  }

  if (!run) {
    return (
      <section aria-labelledby="run-title" className="grid gap-4">
        <h1 id="run-title" className="text-2xl font-semibold tracking-tight">
          Run
        </h1>
        {feed.accessDenied ? (
          <Card>
            <CardContent className="grid place-items-center gap-3 py-10 text-center">
              <span aria-hidden className="grid size-12 place-items-center rounded-full bg-muted text-muted-foreground">
                <X className="size-5" />
              </span>
              <div>
                <h2 className="text-lg font-semibold">You do not have access to this run</h2>
                <p className="mt-1 text-sm text-muted-foreground">Ask a project owner for access, or open a project you belong to.</p>
              </div>
              <Button asChild>
                <a href="#/projects">Back to projects</a>
              </Button>
            </CardContent>
          </Card>
        ) : feed.error ? (
          <Alert variant="error">
            <AlertTitle className="flex flex-wrap items-center justify-between gap-2">
              <span>{feed.error}</span>
              <Button variant="outline" size="sm" onClick={feed.refresh}>
                <RefreshCw aria-hidden />
                Try again
              </Button>
            </AlertTitle>
          </Alert>
        ) : (
          <Card role="status" aria-live="polite">
            <CardContent className="flex items-center gap-3 py-6">
              <Skeleton className="size-9 rounded-md" />
              <span className="text-sm text-muted-foreground">Loading run evidence…</span>
            </CardContent>
          </Card>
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

  const blockers = [...new Set([...approvalBlockers, ...mergeBlockers])];
  const retry = retryEvent(feed.events);
  const lastStatus = `${run.status.replaceAll('_', ' ')} · attempt ${run.attempt} of ${run.maxAttempts}`;
  const passedGates = evidence?.gates.filter((gate) => gate.status === 'passed').length ?? 0;
  const totalGates = evidence?.gates.length ?? 0;

  // Readiness is derived from the same facts the action buttons use, so the
  // meter can never claim an approval is possible when it is not.
  const readiness = run.status === 'MERGED' ? 4 : !gatesPassed ? 0 : !reviewApproved ? 1 : !run.humanApproval ? 2 : 3;

  return (
    <section aria-labelledby="run-title" className="grid grid-cols-1 gap-5">
      <div>
        <a
          href={`#/projects/${run.projectId}`}
          className="inline-flex items-center gap-1 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/45"
        >
          ← Back to project
        </a>
      </div>

      <div className="grid grid-cols-1 gap-3">
        <h1 id="run-title" className="flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-tight">
          Run <code className="rounded bg-muted px-2 py-0.5 font-mono text-base font-medium">{run.id.slice(0, 8)}</code>
        </h1>
        <div className="run-meta flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <StatusBadge status={run.status} />
          <span>{run.branchName}</span>
          <span aria-hidden>·</span>
          <span>
            attempt {run.attempt} of {run.maxAttempts}
          </span>
          <span aria-hidden>·</span>
          <span>updated {formatDate(run.updatedAt)}</span>
          <ConnectionStatus connection={feed.connection} />
        </div>
        <p className="sr-only" role="status" aria-live="polite">
          {lastStatus}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatTile label="Attempt" value={`${run.attempt} of ${run.maxAttempts}`} />
        <StatTile label="Quality gates" value={`${passedGates} of ${totalGates} passed`} />
        <StatTile label="Independent review" value={<span className="capitalize">{run.reviewStatus}</span>} />
      </div>

      {feed.connection === 'reconnecting' && (
        <Alert variant="warning">
          <AlertTriangle aria-hidden />
          <AlertTitle className="flex flex-wrap items-center justify-between gap-2">
            <span>Live updates are reconnecting: {feed.error ?? 'the API did not answer.'} The last known state stays visible.</span>
            <Button variant="outline" size="sm" onClick={feed.refresh}>
              <RefreshCw aria-hidden />
              Retry now
            </Button>
          </AlertTitle>
        </Alert>
      )}
      {feed.accessDenied && (
        <Alert variant="error">
          <AlertTitle className="flex flex-wrap items-center justify-between gap-2">
            <span>This run is no longer available to your account.</span>
            <Button variant="outline" size="sm" asChild>
              <a href="#/projects">Back to projects</a>
            </Button>
          </AlertTitle>
        </Alert>
      )}
      {actionError && (
        <Alert variant="error">
          <AlertTitle>{actionError}</AlertTitle>
        </Alert>
      )}
      {run.error && (
        <Alert variant="error">
          <AlertTitle>Run error: {run.error}</AlertTitle>
        </Alert>
      )}

      {(retry || run.attempt > 1) && (
        <Alert variant="info">
          <History aria-hidden />
          <AlertTitle>
            {run.status === 'FAILED' ? 'Retries are exhausted for this run.' : 'This run was retried.'} Attempt {run.attempt} of {run.maxAttempts}.
          </AlertTitle>
          {retry?.payload.message ? <AlertDescription>{String(retry.payload.message)}</AlertDescription> : null}
        </Alert>
      )}

      <Card>
        <CardHeader className="border-b border-border pb-4">
          <CardTitle>
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <Stamp aria-hidden className="size-4 text-brand" />
              Approval and merge
            </h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 pt-4">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted-foreground">Proposed commit</dt>
              <dd className="mt-0.5">
                <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs" title={run.commitSha ?? 'Not recorded'}>
                  {shortSha(run.commitSha)}
                </code>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Reviewed base</dt>
              <dd className="mt-0.5">
                <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs" title={run.baseCommitSha ?? 'Not recorded'}>
                  {shortSha(run.baseCommitSha)}
                </code>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Merged commit</dt>
              <dd className="mt-0.5">
                <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs" title={run.mergedCommitSha ?? 'Not recorded'}>
                  {shortSha(run.mergedCommitSha)}
                </code>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Quality gates</dt>
              <dd className="mt-0.5">{gatesPassed ? 'all passed' : 'not all passed'}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Independent review</dt>
              <dd className="mt-0.5">{run.reviewStatus}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Human approval</dt>
              <dd className="mt-0.5">
                {run.humanApproval ? `${run.humanApproval.userId.slice(0, 8)} at ${formatDate(run.humanApproval.approvedAt)}` : 'none yet'}
              </dd>
            </div>
          </dl>

          <div role="group" aria-label="Approval readiness" className="grid grid-cols-1 gap-2">
            <div className="tick-meter" aria-hidden>
              {[0, 1, 2, 3].map((index) => (
                <span key={index} data-on={index < readiness} />
              ))}
            </div>
            <ol className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              <ReadyStep done={readiness > 0} active={readiness === 0} label="Gates passed" />
              <ReadyStep done={readiness > 1} active={readiness === 1} label="Review approved" />
              <ReadyStep done={readiness > 2} active={readiness === 2} label="Human approval" />
              <ReadyStep done={readiness > 3} active={readiness === 3} label="Merge and push" />
            </ol>
          </div>

          <Alert variant="info">
            <ShieldCheck aria-hidden />
            <AlertDescription>
              <strong>What approval does:</strong> it records your user id against exactly commit {shortSha(run.commitSha)}. It does not merge or push anything.{' '}
              <strong>What merge does:</strong> it is a separate action available only to the approving user, re-checks the reviewed base and the proposed
              commit, then pushes that exact commit to the project default branch. If the branch or base changed, the approval is stale and the merge is
              refused. Review the exact diff below first.
            </AlertDescription>
          </Alert>

          {blockers.length > 0 && (
            <Alert variant="warning">
              <AlertTriangle aria-hidden />
              <AlertTitle>Before you can approve or merge</AlertTitle>
              <AlertDescription>
                <ul className="blockers mt-1 grid list-disc gap-0.5 pl-5" id="approval-blockers">
                  {blockers.map((blocker) => (
                    <li key={blocker}>{blocker}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          )}

          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() => void act('approve')}
              disabled={!canApprove || pending !== null}
              aria-busy={pending === 'approve'}
              aria-describedby={blockers.length > 0 ? 'approval-blockers' : undefined}
            >
              <Stamp aria-hidden />
              Approve commit {shortSha(run.commitSha)}
            </Button>
            {approvedByMe && (
              <Button variant="destructive" onClick={() => setMergeOpen(true)} disabled={!canMerge || pending !== null} aria-busy={pending === 'merge'}>
                <GitCommitHorizontal aria-hidden />
                Merge and push approved commit
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        <Card>
          <CardHeader className="border-b border-border pb-4">
            <CardTitle>
              <h2 className="text-base font-semibold">Quality gates</h2>
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-4">
            {evidence === null || evidence.gates.length === 0 ? (
              <p className="text-sm text-muted-foreground">No gate results have been recorded yet.</p>
            ) : (
              <ul className="gate-list flex list-none flex-col gap-4 p-0">
                {evidence.gates.map((gate) => (
                  <li key={gate.id}>
                    <div className="gate-head mb-1.5 flex flex-wrap items-center justify-between gap-2">
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{gate.id}</code>
                      <StatusBadge status={gate.status} />
                    </div>
                    <pre className="payload" tabIndex={0}>
                      {gate.output || 'No output.'}
                    </pre>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="border-b border-border pb-4">
            <CardTitle>
              <h2 className="text-base font-semibold">Review evidence</h2>
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={evidence?.review.status ?? run.reviewStatus} />
              <span className="text-sm text-muted-foreground">by {evidence?.review.reviewer ?? 'orbit-independent-reviewer-v1'}</span>
            </div>
            <p className="mt-2 text-sm">{evidence?.review.summary || 'No review summary recorded.'}</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="border-b border-border pb-4">
          <CardTitle>
            <h2 className="text-base font-semibold">Exact proposed diff</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-4">
          <code className="mb-2 block rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{evidence?.diffStat || 'No diff stat captured.'}</code>
          <DiffView diff={evidence?.diff ?? ''} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="border-b border-border pb-4">
          <CardTitle>
            <h2 className="text-base font-semibold">Run history</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-4">
          {feed.transitions.length === 0 ? (
            <p className="text-sm text-muted-foreground">No status transitions have been recorded yet.</p>
          ) : (
            <ol className="transition-list m-0 flex list-none flex-col gap-4 p-0">
              {feed.transitions.map((transition, index) => (
                <li key={`${transition.createdAt}-${index}`} className="relative border-l-2 border-border pl-4">
                  <span aria-hidden className="absolute top-1 -left-[5px] size-2 rounded-full bg-brand" />
                  <div className="gate-head flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm">
                      <span className="text-muted-foreground">{transition.fromStatus ?? 'start'}</span>
                      {' → '}
                      <strong className="font-semibold">{transition.toStatus}</strong>
                    </span>
                    <span className="text-xs text-muted-foreground">{formatDate(transition.createdAt)}</span>
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {transition.cause} · attempt {transition.attempt} · {transitionSummary(transition)}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </CardContent>
      </Card>

      <EventTimeline events={feed.events} />

      <Dialog
        open={mergeOpen}
        onOpenChange={(open) => {
          setMergeOpen(open);
          if (!open) setMergeAcknowledged(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Merge this commit?</DialogTitle>
            <DialogDescription>
              This pushes commit {shortSha(run.commitSha)} to the default branch of this project. It cannot be undone from Orbit.
            </DialogDescription>
          </DialogHeader>
          <dl className="grid grid-cols-1 gap-2 rounded-lg border border-border bg-muted/40 p-3 text-sm">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">Proposed commit</dt>
              <dd>
                <code className="font-mono text-xs">{shortSha(run.commitSha)}</code>
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">Reviewed base</dt>
              <dd>
                <code className="font-mono text-xs">{shortSha(run.baseCommitSha)}</code>
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">Branch</dt>
              <dd className="font-mono text-xs">{run.branchName}</dd>
            </div>
          </dl>
          {mergeBlockers.length > 0 && (
            <Alert variant="warning">
              <AlertTriangle aria-hidden />
              <AlertTitle>Merge is currently blocked</AlertTitle>
              <AlertDescription>
                <ul className="mt-1 grid list-disc gap-0.5 pl-5">
                  {mergeBlockers.map((blocker) => (
                    <li key={blocker}>{blocker}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          )}
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 rounded border-input accent-[var(--brand)]"
              checked={mergeAcknowledged}
              onChange={(event) => setMergeAcknowledged(event.target.checked)}
            />
            <span>I understand merging pushes this exact commit to the project default branch and cannot be undone from Orbit.</span>
          </label>
          <DialogFooter>
            <Button variant="outline" onClick={() => setMergeOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={!mergeAcknowledged || pending !== null}
              aria-busy={pending === 'merge'}
              onClick={() => {
                void act('merge').then((ok) => {
                  if (ok) setMergeOpen(false);
                });
              }}
            >
              <GitCommitHorizontal aria-hidden />
              {pending === 'merge' ? 'Merging…' : 'Confirm merge'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
