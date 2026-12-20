import type { ProjectDto, RunDto, StoryDto } from '@orbit/contracts';
import { PlayCircleOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Collapse, Empty, Flex, Form, Input, Listy, Skeleton, Tag, Typography, theme as antdTheme } from 'antd';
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

export function ProjectPage({ projectId }: { projectId: string }) {
  const { token } = antdTheme.useToken();
  const [project, setProject] = useState<ProjectDto | null>(null);
  const [stories, setStories] = useState<StoryDto[] | null>(null);
  const [runs, setRuns] = useState<RunDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingStory, setPendingStory] = useState<string | null>(null);
  const [savingStory, setSavingStory] = useState(false);
  const dispatchKeys = useRef(new Map<string, string>());
  const [storyForm] = Form.useForm<StoryDraft>();

  const load = useCallback(async () => {
    try {
      const [projects, storyList, runList] = await Promise.all([api.projects(), api.stories(projectId), api.runs(projectId)]);
      setProject(projects.projects.find((entry) => entry.id === projectId) ?? null);
      setStories(storyList.stories);
      setRuns(runList.runs);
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

  return (
    <section aria-labelledby="project-title">
      <a href="#/projects">← All projects</a>
      <Typography.Title level={1} id="project-title">
        {project?.name ?? 'Project'}
      </Typography.Title>
      <Typography.Paragraph type="secondary">
        A story becomes a run. The worker isolates the change, runs the gates and leaves the evidence for you.
      </Typography.Paragraph>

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

      <div className="project-grid">
        <Card
          title={
            <Typography.Title level={2} style={{ margin: 0 }}>
              Stories
            </Typography.Title>
          }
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
              <Input maxLength={160} />
            </Form.Item>
            <Form.Item
              label="Description"
              name="description"
              rules={[
                { required: true, message: 'Describe the change.' },
                { min: 10, max: 10_000, message: 'Use 10 to 10000 characters.' },
              ]}
            >
              <Input.TextArea rows={4} maxLength={10_000} />
            </Form.Item>
            <Form.Item
              label="Acceptance criteria"
              name="acceptanceCriteria"
              rules={[
                { required: true, message: 'List the acceptance criteria.' },
                { min: 3, max: 10_000, message: 'Use 3 to 10000 characters.' },
              ]}
            >
              <Input.TextArea rows={3} maxLength={10_000} />
            </Form.Item>
            <Button type="primary" htmlType="submit" icon={<PlusOutlined />} loading={savingStory}>
              Create story
            </Button>
          </Form>
        </Card>
      </div>

      <Card
        title={
          <Typography.Title level={2} style={{ margin: 0 }}>
            Runs
          </Typography.Title>
        }
        style={{ marginTop: token.margin }}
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
    </section>
  );
}
