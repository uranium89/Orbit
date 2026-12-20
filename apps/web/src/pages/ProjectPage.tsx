import type { OrbitConfig, ProjectDto, RunDto, StoryDto } from '@orbit/contracts';
import { BookOutlined, PlayCircleOutlined, PlusOutlined, ReloadOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import {
  Alert,
  Button,
  Card,
  Col,
  Collapse,
  Descriptions,
  Empty,
  Flex,
  Form,
  Input,
  Listy,
  Row,
  Skeleton,
  Statistic,
  Tabs,
  Tag,
  Typography,
  theme as antdTheme,
  type InputRef,
} from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';

import { api, errorMessage } from '../api';
import { StatusBadge } from '../components/StatusBadge';
import { formatDate, newIdempotencyKey, shortSha } from '../format';
import { navigate } from '../router';

interface StoryDraft {
  title: string;
  description: string;
  acceptanceCriteria: string;
}

const emptyDraft: StoryDraft = { title: '', description: '', acceptanceCriteria: '' };

type ProjectTab = 'stories' | 'runs';

export function ProjectPage({ projectId }: { projectId: string }) {
  const { token } = antdTheme.useToken();
  const [project, setProject] = useState<ProjectDto | null>(null);
  const [stories, setStories] = useState<StoryDto[] | null>(null);
  const [runs, setRuns] = useState<RunDto[] | null>(null);
  const [gates, setGates] = useState<OrbitConfig['gates'] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingStory, setPendingStory] = useState<string | null>(null);
  const [savingStory, setSavingStory] = useState(false);
  const [tab, setTab] = useState<ProjectTab>('stories');
  const dispatchKeys = useRef(new Map<string, string>());
  const titleRef = useRef<InputRef>(null);
  const [storyForm] = Form.useForm<StoryDraft>();

  const load = useCallback(async () => {
    try {
      const [projects, storyList, runList, config] = await Promise.all([
        api.projects(),
        api.stories(projectId),
        api.runs(projectId),
        // The gate contract is guidance, not a reason to hide the project.
        api.projectConfig(projectId).catch(() => null),
      ]);
      setProject(projects.projects.find((entry) => entry.id === projectId) ?? null);
      setStories(storyList.stories);
      setRuns(runList.runs);
      setGates(config?.config.gates ?? null);
      setError(null);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }, [projectId]);

  useEffect(() => {
    // Initial fetch on mount; the loader owns the async state updates.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function createStory(values: StoryDraft): Promise<void> {
    setSavingStory(true);
    setError(null);
    try {
      await api.createStory(projectId, values);
      storyForm.resetFields();
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSavingStory(false);
    }
  }

  async function dispatch(story: StoryDto): Promise<void> {
    setPendingStory(story.id);
    setError(null);
    const key = dispatchKeys.current.get(story.id) ?? newIdempotencyKey('dispatch');
    dispatchKeys.current.set(story.id, key);
    try {
      const result = await api.dispatch(story.id, key);
      dispatchKeys.current.delete(story.id);
      navigate(`/runs/${result.run.id}`);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPendingStory(null);
    }
  }

  const latestRun = runs?.[0] ?? null;

  return (
    <section aria-labelledby="project-title">
      <a href="#/projects">← All projects</a>
      <Flex align="start" justify="space-between" gap="middle" wrap style={{ marginTop: token.marginXS }}>
        <div style={{ minWidth: 0 }}>
          <Typography.Title level={1} id="project-title" style={{ marginBottom: token.marginXS }}>
            {project?.name ?? 'Project'}
          </Typography.Title>
          <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
            A story becomes a run. The worker isolates the change, runs the gates and leaves the evidence for you.
          </Typography.Paragraph>
        </div>
        <Button
          type="primary"
          icon={<PlusOutlined />}
          onClick={() => {
            setTab('stories');
            requestAnimationFrame(() => titleRef.current?.focus());
          }}
        >
          New story
        </Button>
      </Flex>

      <Row gutter={[token.margin, token.margin]} style={{ marginTop: token.margin, marginBottom: token.margin }}>
        <Col xs={24} sm={12} xl={6}>
          <Card style={{ height: '100%' }}>
            <Statistic title="Stories" value={stories?.length ?? 0} prefix={<BookOutlined />} loading={stories === null} />
          </Card>
        </Col>
        <Col xs={24} sm={12} xl={6}>
          <Card style={{ height: '100%' }}>
            <Statistic title="Runs" value={runs?.length ?? 0} prefix={<PlayCircleOutlined />} loading={runs === null} />
          </Card>
        </Col>
        <Col xs={24} sm={12} xl={6}>
          <Card style={{ height: '100%' }}>
            <Statistic title="Gates configured" value={gates?.length ?? 0} prefix={<SafetyCertificateOutlined />} loading={gates === null} />
          </Card>
        </Col>
        <Col xs={24} sm={12} xl={6}>
          <Card style={{ height: '100%' }}>
            <Typography.Text type="secondary">Latest run</Typography.Text>
            <div style={{ marginTop: token.marginXS }}>
              {latestRun ? (
                <Flex align="center" gap="small" wrap>
                  <StatusBadge status={latestRun.status} />
                  <Typography.Text type="secondary">{formatDate(latestRun.createdAt)}</Typography.Text>
                </Flex>
              ) : (
                <Typography.Text type="secondary">No runs yet</Typography.Text>
              )}
            </div>
          </Card>
        </Col>
      </Row>

      <Card title="Project overview" size="small" style={{ marginBottom: token.margin }}>
        <Descriptions
          size="small"
          column={{ xs: 1, sm: 1, md: 3 }}
          items={[
            { key: 'repository', label: 'Repository', children: project?.name ?? 'Loading…' },
            { key: 'branch', label: 'Default branch', children: <Typography.Text code>{project?.defaultBranch ?? '…'}</Typography.Text> },
            { key: 'created', label: 'Created', children: project ? formatDate(project.createdAt) : '…' },
          ]}
        />
      </Card>

      <Alert
        type="info"
        showIcon
        title="Scaffold and gate expectations"
        style={{ marginBottom: token.margin }}
        description={
          <>
            <Typography.Paragraph style={{ marginBottom: token.marginXS }}>
              Gates run from the reviewed base commit and cannot be changed by an agent run. Name the exact files to create or edit in the story.
            </Typography.Paragraph>
            {gates ? (
              <ul className="gate-expectations" style={{ margin: 0, paddingLeft: token.padding }}>
                {gates.map((gate) => (
                  <li key={gate.id}>
                    <Typography.Text code>{gate.id}</Typography.Text> {gate.command}
                  </li>
                ))}
              </ul>
            ) : (
              <Typography.Paragraph type="secondary" style={{ marginBottom: token.marginXS }}>
                No .orbit.yml gates are readable on the default branch.
              </Typography.Paragraph>
            )}
            <Typography.Paragraph type="secondary" style={{ margin: `${token.marginXS}px 0 0` }}>
              The default security gate reads agent.js, so a docs-only story fails it. A run that changes no file fails before gates or review.
            </Typography.Paragraph>
          </>
        }
      />

      {error && (
        <Alert
          type="error"
          showIcon
          title={error}
          style={{ marginBottom: token.margin }}
          action={
            <Button size="small" icon={<ReloadOutlined />} onClick={() => void load()}>
              Try again
            </Button>
          }
        />
      )}
      <p className="sr-only" role="status" aria-live="polite">
        {pendingStory ? 'Dispatching a run…' : stories ? `${stories.length} stories and ${runs?.length ?? 0} runs loaded.` : 'Loading the project…'}
      </p>

      <Tabs
        activeKey={tab}
        onChange={(key) => setTab(key as ProjectTab)}
        items={[
          {
            key: 'stories',
            label: 'Stories',
            children: (
              <div className="project-grid">
                <Card
                  title={
                    <Typography.Title level={2} style={{ margin: 0 }}>
                      Stories
                    </Typography.Title>
                  }
                  extra={stories ? <Tag>{stories.length}</Tag> : undefined}
                >
                  {stories === null ? (
                    <Skeleton active paragraph={{ rows: 3 }} title={false} />
                  ) : stories.length === 0 ? (
                    <Empty description="No stories yet. Write the first one beside this list." />
                  ) : (
                    <Listy
                      items={stories}
                      rowKey="id"
                      itemRender={(story) => (
                        <div className="story" style={{ padding: `${token.paddingSM}px 0` }}>
                          <Flex align="center" justify="space-between" gap="small" wrap>
                            <Typography.Title level={3} style={{ margin: 0 }}>
                              {story.title}
                            </Typography.Title>
                            <Button
                              icon={<PlayCircleOutlined />}
                              onClick={() => void dispatch(story)}
                              disabled={pendingStory !== null}
                              loading={pendingStory === story.id}
                            >
                              Dispatch run
                            </Button>
                          </Flex>
                          <Typography.Paragraph type="secondary" style={{ marginTop: token.marginXS }}>
                            {story.description}
                          </Typography.Paragraph>
                          <Collapse
                            ghost
                            size="small"
                            items={[{ key: 'refined', label: 'Refined story', children: <pre className="payload">{story.refinedStory}</pre> }]}
                          />
                        </div>
                      )}
                    />
                  )}
                </Card>

                <Card
                  title={
                    <Typography.Title level={2} style={{ margin: 0 }}>
                      New story
                    </Typography.Title>
                  }
                >
                  <Form<StoryDraft> form={storyForm} layout="vertical" initialValues={emptyDraft} onFinish={(values) => void createStory(values)}>
                    <Form.Item
                      label="Title"
                      name="title"
                      rules={[
                        { required: true, message: 'Enter a title.' },
                        { min: 3, max: 160, message: 'Use 3 to 160 characters.' },
                      ]}
                    >
                      <Input ref={titleRef} maxLength={160} />
                    </Form.Item>
                    <Form.Item
                      label="Description"
                      name="description"
                      extra="Name the exact files or modules to create or edit, and the behavior you expect."
                      rules={[
                        { required: true, message: 'Describe the change.' },
                        { min: 10, max: 10_000, message: 'Use 10 to 10000 characters.' },
                      ]}
                    >
                      <Input.TextArea
                        rows={4}
                        maxLength={10_000}
                        placeholder="Create agent.js exporting deliver(value) and agent.test.js covering it with node --test."
                      />
                    </Form.Item>
                    <Form.Item
                      label="Acceptance criteria"
                      name="acceptanceCriteria"
                      extra="Write criteria the project gates can verify, and say which artifacts must exist."
                      rules={[
                        { required: true, message: 'List the acceptance criteria.' },
                        { min: 3, max: 10_000, message: 'Use 3 to 10000 characters.' },
                      ]}
                    >
                      <Input.TextArea
                        rows={3}
                        maxLength={10_000}
                        placeholder="agent.js exists, agent.test.js passes under node --test, and the security gate reads agent.js without error."
                      />
                    </Form.Item>
                    <Button type="primary" htmlType="submit" icon={<PlusOutlined />} loading={savingStory}>
                      Create story
                    </Button>
                  </Form>
                </Card>
              </div>
            ),
          },
          {
            key: 'runs',
            label: 'Runs',
            children: (
              <Card
                title={
                  <Typography.Title level={2} style={{ margin: 0 }}>
                    Runs
                  </Typography.Title>
                }
                extra={runs ? <Tag>{runs.length}</Tag> : undefined}
              >
                {runs === null ? (
                  <Skeleton active paragraph={{ rows: 3 }} title={false} />
                ) : runs.length === 0 ? (
                  <Empty description="No runs yet. Dispatch a story to start one." />
                ) : (
                  <div className="run-list">
                    <Listy
                      items={runs}
                      rowKey="id"
                      itemRender={(run) => (
                        <div style={{ padding: `${token.paddingXS}px 0` }}>
                          <a className="run-link" href={`#/runs/${run.id}`}>
                            <Flex align="center" gap="small" wrap>
                              <StatusBadge status={run.status} />
                              <Typography.Text code>{shortSha(run.commitSha)}</Typography.Text>
                              <Typography.Text type="secondary">{run.branchName}</Typography.Text>
                              <Typography.Text type="secondary">
                                attempt {run.attempt} of {run.maxAttempts}
                              </Typography.Text>
                              {run.error && <Tag color="error">retry or failure recorded</Tag>}
                              <Typography.Text type="secondary">{formatDate(run.createdAt)}</Typography.Text>
                            </Flex>
                          </a>
                          {run.error && (
                            <Typography.Paragraph type="danger" style={{ margin: `${token.marginXS}px 0 0` }}>
                              {run.error}
                            </Typography.Paragraph>
                          )}
                        </div>
                      )}
                    />
                  </div>
                )}
              </Card>
            ),
          },
        ]}
      />
    </section>
  );
}
