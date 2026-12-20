import type { RunEventDto, RunTransitionDto } from '@orbit/contracts';
import { ReloadOutlined } from '@ant-design/icons';
import {
  Alert,
  App as AntApp,
  Badge,
  Button,
  Card,
  Checkbox,
  Descriptions,
  Empty,
  Flex,
  Result,
  Row,
  Col,
  Skeleton,
  Statistic,
  Steps,
  Timeline,
  Typography,
  theme as antdTheme,
} from 'antd';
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

const connectionBadge: Record<ConnectionState, 'success' | 'processing' | 'default' | 'error' | 'warning'> = {
  connecting: 'processing',
  live: 'success',
  reconnecting: 'warning',
  paused: 'default',
  ended: 'default',
};

function ConnectionStatus({ connection }: { connection: ConnectionState }) {
  return (
    <span className="connection">
      <Badge status={connectionBadge[connection]} text={connectionLabels[connection]} />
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
  const { token } = antdTheme.useToken();
  const { message } = AntApp.useApp();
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
      message.success(kind === 'approve' ? 'Approval recorded.' : 'Merge requested.');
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
        <Typography.Title level={1} id="run-title">
          Run
        </Typography.Title>
        {feed.accessDenied ? (
          <Result
            status="403"
            title="You do not have access to this run"
            subTitle="Ask a project owner for access, or open a project you belong to."
            extra={
              <Button type="primary" href="#/projects">
                Back to projects
              </Button>
            }
          />
        ) : feed.error ? (
          <Alert
            type="error"
            showIcon
            title={feed.error}
            action={
              <Button size="small" icon={<ReloadOutlined />} onClick={feed.refresh}>
                Try again
              </Button>
            }
          />
        ) : (
          <Card role="status" aria-live="polite">
            <Flex align="center" gap="middle">
              <Skeleton.Button active />
              <Typography.Text>Loading run evidence…</Typography.Text>
            </Flex>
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
  // stepper can never claim an approval is possible when it is not.
  const readiness = run.status === 'MERGED' ? 4 : !gatesPassed ? 0 : !reviewApproved ? 1 : !run.humanApproval ? 2 : 3;
  const stepStatus = (index: number): 'finish' | 'process' | 'wait' | 'error' => {
    if (index < readiness) return 'finish';
    if (index > readiness) return 'wait';
    return run.status === 'FAILED' ? 'error' : 'process';
  };

  return (
    <section aria-labelledby="run-title">
      <a href={`#/projects/${run.projectId}`}>← Back to project</a>
      <Typography.Title level={1} id="run-title">
        Run <Typography.Text code>{run.id.slice(0, 8)}</Typography.Text>
      </Typography.Title>
      <Flex className="run-meta" align="center" gap="small" wrap style={{ marginBottom: token.margin }}>
        <StatusBadge status={run.status} />
        <Typography.Text type="secondary">{run.branchName}</Typography.Text>
        <Typography.Text type="secondary">
          attempt {run.attempt} of {run.maxAttempts}
        </Typography.Text>
        <Typography.Text type="secondary">updated {formatDate(run.updatedAt)}</Typography.Text>
        <ConnectionStatus connection={feed.connection} />
      </Flex>
      <p className="sr-only" role="status" aria-live="polite">
        {lastStatus}
      </p>

      <Row gutter={[token.margin, token.margin]} style={{ marginBottom: token.margin }}>
        <Col xs={24} sm={8}>
          <Card style={{ height: '100%' }}>
            <Statistic title="Attempt" value={run.attempt} suffix={`of ${run.maxAttempts}`} />
          </Card>
        </Col>
        <Col xs={24} sm={8}>
          <Card style={{ height: '100%' }}>
            <Statistic title="Quality gates" value={passedGates} suffix={`of ${totalGates} passed`} />
          </Card>
        </Col>
        <Col xs={24} sm={8}>
          <Card style={{ height: '100%' }}>
            <Statistic title="Independent review" value={run.reviewStatus} styles={{ content: { textTransform: 'capitalize' } }} />
          </Card>
        </Col>
      </Row>

      {feed.connection === 'reconnecting' && (
        <Alert
          type="warning"
          showIcon
          title={`Live updates are reconnecting: ${feed.error ?? 'the API did not answer.'} The last known state stays visible.`}
          style={{ marginBottom: token.margin }}
          action={
            <Button size="small" icon={<ReloadOutlined />} onClick={feed.refresh}>
              Retry now
            </Button>
          }
        />
      )}
      {feed.accessDenied && (
        <Alert
          type="error"
          showIcon
          title="This run is no longer available to your account."
          action={
            <Button size="small" href="#/projects">
              Back to projects
            </Button>
          }
          style={{ marginBottom: token.margin }}
        />
      )}
      {actionError && <Alert type="error" showIcon title={actionError} style={{ marginBottom: token.margin }} />}
      {run.error && <Alert type="error" showIcon title={`Run error: ${run.error}`} style={{ marginBottom: token.margin }} />}

      {(retry || run.attempt > 1) && (
        <Alert
          type="info"
          showIcon
          title={`${run.status === 'FAILED' ? 'Retries are exhausted for this run.' : 'This run was retried.'} Attempt ${run.attempt} of ${run.maxAttempts}.`}
          description={retry?.payload.message ? String(retry.payload.message) : undefined}
          style={{ marginBottom: token.margin }}
        />
      )}

      <Card
        title={
          <Typography.Title level={2} style={{ margin: 0 }}>
            Approval and merge
          </Typography.Title>
        }
        style={{ marginBottom: token.margin }}
      >
        <Descriptions
          column={{ xs: 1, sm: 1, md: 2 }}
          items={[
            {
              key: 'commit',
              label: 'Proposed commit',
              children: (
                <Typography.Text code title={run.commitSha ?? 'Not recorded'}>
                  {shortSha(run.commitSha)}
                </Typography.Text>
              ),
            },
            {
              key: 'base',
              label: 'Reviewed base',
              children: (
                <Typography.Text code title={run.baseCommitSha ?? 'Not recorded'}>
                  {shortSha(run.baseCommitSha)}
                </Typography.Text>
              ),
            },
            {
              key: 'merged',
              label: 'Merged commit',
              children: (
                <Typography.Text code title={run.mergedCommitSha ?? 'Not recorded'}>
                  {shortSha(run.mergedCommitSha)}
                </Typography.Text>
              ),
            },
            { key: 'gates', label: 'Quality gates', children: gatesPassed ? 'all passed' : 'not all passed' },
            { key: 'review', label: 'Independent review', children: run.reviewStatus },
            {
              key: 'human',
              label: 'Human approval',
              children: run.humanApproval ? `${run.humanApproval.userId.slice(0, 8)} at ${formatDate(run.humanApproval.approvedAt)}` : 'none yet',
            },
          ]}
        />

        <Steps
          size="small"
          type="dot"
          aria-label="Approval readiness"
          style={{ marginBottom: token.margin }}
          items={[
            { title: 'Gates passed', status: stepStatus(0) },
            { title: 'Review approved', status: stepStatus(1) },
            { title: 'Human approval', status: stepStatus(2) },
            { title: 'Merge and push', status: stepStatus(3) },
          ]}
        />

        <Alert
          type="info"
          showIcon
          style={{ marginBottom: token.margin }}
          title={
            <>
              <strong>What approval does:</strong> it records your user id against exactly commit {shortSha(run.commitSha)}. It does not merge or push anything.{' '}
              <strong>What merge does:</strong> it is a separate action available only to the approving user, re-checks the reviewed base and the proposed
              commit, then pushes that exact commit to the project default branch. If the branch or base changed, the approval is stale and the merge is
              refused. Review the exact diff below first.
            </>
          }
        />

        {blockers.length > 0 && (
          <Alert
            type="warning"
            showIcon
            title="Before you can approve or merge"
            description={
              <ul className="blockers" id="approval-blockers">
                {blockers.map((blocker) => (
                  <li key={blocker}>{blocker}</li>
                ))}
              </ul>
            }
            style={{ marginBottom: token.margin }}
          />
        )}

        <Flex gap="small" wrap>
          <Button
            type="primary"
            onClick={() => void act('approve')}
            disabled={!canApprove || pending !== null}
            loading={pending === 'approve'}
            aria-describedby={blockers.length > 0 ? 'approval-blockers' : undefined}
          >
            Approve commit {shortSha(run.commitSha)}
          </Button>
          {approvedByMe && (
            <Button
              type="primary"
              danger
              onClick={() => void act('merge')}
              disabled={!canMerge || !mergeAcknowledged || pending !== null}
              loading={pending === 'merge'}
            >
              Merge and push approved commit
            </Button>
          )}
        </Flex>

        {approvedByMe && canMerge && (
          <Checkbox checked={mergeAcknowledged} onChange={(event) => setMergeAcknowledged(event.target.checked)} style={{ marginTop: token.margin }}>
            I understand merging pushes this exact commit to the project default branch and cannot be undone from Orbit.
          </Checkbox>
        )}
      </Card>

      <Row gutter={[token.margin, token.margin]} style={{ marginBottom: token.margin }}>
        <Col xs={24} xl={12}>
          <Card
            title={
              <Typography.Title level={2} style={{ margin: 0 }}>
                Quality gates
              </Typography.Title>
            }
            style={{ height: '100%' }}
          >
            {evidence === null || evidence.gates.length === 0 ? (
              <Typography.Text type="secondary">No gate results have been recorded yet.</Typography.Text>
            ) : (
              <ul className="gate-list">
                {evidence.gates.map((gate) => (
                  <li key={gate.id}>
                    <Flex className="gate-head" align="center" justify="space-between" gap="small" wrap>
                      <Typography.Text code>{gate.id}</Typography.Text>
                      <StatusBadge status={gate.status} />
                    </Flex>
                    <pre className="payload">{gate.output || 'No output.'}</pre>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </Col>

        <Col xs={24} xl={12}>
          <Card
            title={
              <Typography.Title level={2} style={{ margin: 0 }}>
                Review evidence
              </Typography.Title>
            }
            style={{ height: '100%' }}
          >
            <Flex align="center" gap="small" wrap>
              <StatusBadge status={evidence?.review.status ?? run.reviewStatus} />
              <Typography.Text type="secondary">by {evidence?.review.reviewer ?? 'orbit-independent-reviewer-v1'}</Typography.Text>
            </Flex>
            <Typography.Paragraph style={{ marginTop: token.marginXS }}>{evidence?.review.summary || 'No review summary recorded.'}</Typography.Paragraph>
          </Card>
        </Col>
      </Row>

      <Card
        title={
          <Typography.Title level={2} style={{ margin: 0 }}>
            Exact proposed diff
          </Typography.Title>
        }
        style={{ marginBottom: token.margin }}
      >
        <Typography.Text code style={{ display: 'block', marginBottom: token.marginXS }}>
          {evidence?.diffStat || 'No diff stat captured.'}
        </Typography.Text>
        <DiffView diff={evidence?.diff ?? ''} />
      </Card>

      <Card
        title={
          <Typography.Title level={2} style={{ margin: 0 }}>
            Run history
          </Typography.Title>
        }
        style={{ marginBottom: token.margin }}
      >
        {feed.transitions.length === 0 ? (
          <Empty description="No status transitions have been recorded yet." />
        ) : (
          <Timeline
            items={feed.transitions.map((transition, index) => ({
              key: `${transition.createdAt}-${index}`,
              children: (
                <div>
                  <Flex className="gate-head" align="center" justify="space-between" gap="small" wrap>
                    <span>
                      <Typography.Text type="secondary">{transition.fromStatus ?? 'start'}</Typography.Text>
                      {' → '}
                      <Typography.Text strong>{transition.toStatus}</Typography.Text>
                    </span>
                    <Typography.Text type="secondary">{formatDate(transition.createdAt)}</Typography.Text>
                  </Flex>
                  <Typography.Text type="secondary">
                    {transition.cause} · attempt {transition.attempt} · {transitionSummary(transition)}
                  </Typography.Text>
                </div>
              ),
            }))}
          />
        )}
      </Card>

      <EventTimeline events={feed.events} />
    </section>
  );
}
