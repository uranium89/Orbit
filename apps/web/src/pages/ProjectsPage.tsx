import type { ProjectDto } from '@orbit/contracts';
import { AppstoreOutlined, BranchesOutlined, FolderOpenOutlined, PlusOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Col,
  Empty,
  Flex,
  Form,
  Input,
  Listy,
  Pagination,
  Row,
  Skeleton,
  Statistic,
  Tabs,
  Tag,
  Typography,
  theme as antdTheme,
  type InputRef,
} from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { api, errorMessage } from '../api';
import { NEW_PROJECT_EVENT, consumeNewProjectRequest } from '../app-commands';
import { formatDate } from '../format';

type ProjectsTab = 'list' | 'create';

export function ProjectsPage() {
  const { token } = antdTheme.useToken();
  const { message } = AntApp.useApp();
  const [projects, setProjects] = useState<ProjectDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [tab, setTab] = useState<ProjectsTab>('list');
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 8;
  const nameRef = useRef<InputRef>(null);
  const [form] = Form.useForm<{ name: string }>();

  const load = useCallback(async () => {
    try {
      setProjects((await api.projects()).projects);
      setError(null);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }, []);

  useEffect(() => {
    // Initial fetch on mount; the loader owns the async state updates.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  // A palette command can ask for the create form even before this page mounts.
  useEffect(() => {
    const openCreate = () => setTab('create');
    const onRequest = () => {
      if (consumeNewProjectRequest()) openCreate();
    };
    window.addEventListener(NEW_PROJECT_EVENT, onRequest);
    onRequest();
    return () => window.removeEventListener(NEW_PROJECT_EVENT, onRequest);
  }, []);

  useEffect(() => {
    if (tab !== 'create') return;
    const frame = requestAnimationFrame(() => nameRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [tab]);

  const visibleProjects = useMemo(() => {
    if (!projects) return null;
    const normalized = filter.trim().toLowerCase();
    if (!normalized) return projects;
    return projects
      .filter((project) => `${project.name} ${project.defaultBranch}`.toLowerCase().includes(normalized))
      .sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime());
  }, [projects, filter]);

  const pagedProjects = visibleProjects?.slice((page - 1) * pageSize, page * pageSize) ?? [];

  const newest = useMemo(
    () =>
      projects?.reduce<ProjectDto | null>(
        (latest, project) => (latest === null || new Date(project.createdAt) > new Date(latest.createdAt) ? project : latest),
        null,
      ) ?? null,
    [projects],
  );
  const branchCount = useMemo(() => new Set(projects?.map((project) => project.defaultBranch) ?? []).size, [projects]);

  async function create(values: { name: string }): Promise<void> {
    setPending(true);
    setError(null);
    try {
      await api.createProject(values.name.trim());
      form.resetFields();
      message.success('Project created.');
      setTab('list');
      setPage(1);
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-labelledby="projects-title">
      <Flex align="start" justify="space-between" gap="middle" wrap style={{ marginBottom: token.margin }}>
        <div style={{ minWidth: 0 }}>
          <Typography.Title level={1} id="projects-title" style={{ marginBottom: token.marginXS }}>
            Projects
          </Typography.Title>
          <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
            Each project owns one managed repository. Runs branch from main and wait for your approval.
          </Typography.Paragraph>
        </div>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setTab('create')}>
          New project
        </Button>
      </Flex>

      <Row gutter={[token.margin, token.margin]} style={{ marginBottom: token.margin }}>
        <Col xs={24} sm={12} xl={8}>
          <Card style={{ height: '100%' }}>
            <Statistic title="Projects you can access" value={projects?.length ?? 0} prefix={<AppstoreOutlined />} loading={projects === null} />
          </Card>
        </Col>
        <Col xs={24} sm={12} xl={8}>
          <Card style={{ height: '100%' }}>
            <Statistic title="Managed repositories" value={projects?.length ?? 0} prefix={<FolderOpenOutlined />} loading={projects === null} />
            <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
              One repository per project
            </Typography.Text>
          </Card>
        </Col>
        <Col xs={24} sm={24} xl={8}>
          <Card style={{ height: '100%' }}>
            <Statistic title="Default branches in use" value={branchCount} prefix={<BranchesOutlined />} loading={projects === null} />
            {newest && (
              <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }} ellipsis>
                Newest: {newest.name} · {formatDate(newest.createdAt)}
              </Typography.Text>
            )}
          </Card>
        </Col>
      </Row>

      {error && (
        <div id="projects-error" style={{ marginBottom: token.margin }}>
          <Alert
            type="error"
            showIcon
            title={error}
            action={
              <Button size="small" icon={<ReloadOutlined />} onClick={() => void load()}>
                Try again
              </Button>
            }
          />
        </div>
      )}

      <Tabs
        activeKey={tab}
        onChange={(key) => setTab(key as ProjectsTab)}
        items={[
          {
            key: 'list',
            label: 'All projects',
            children: (
              <Card
                title="All projects"
                extra={
                  <Flex align="center" gap="small">
                    {projects && <Tag>{filter.trim() ? `${visibleProjects?.length ?? 0} of ${projects.length}` : projects.length}</Tag>}
                  </Flex>
                }
              >
                <Input
                  allowClear
                  prefix={<SearchOutlined />}
                  aria-label="Filter projects"
                  placeholder="Filter by project name or branch"
                  value={filter}
                  onChange={(event) => {
                    setFilter(event.target.value);
                    setPage(1);
                  }}
                  style={{ marginBottom: token.margin }}
                />
                {projects === null ? (
                  <div role="status" aria-live="polite">
                    <Skeleton active paragraph={{ rows: 3 }} title />
                  </div>
                ) : visibleProjects && visibleProjects.length === 0 ? (
                  <Empty description={filter.trim() ? `No projects match “${filter.trim()}”.` : 'No projects yet. Create one to give runs a repository.'} />
                ) : (
                  <Listy
                    items={pagedProjects}
                    rowKey="id"
                    itemRender={(project) => (
                      <Flex justify="space-between" align="center" gap="small" wrap style={{ padding: `${token.paddingXS}px 0` }}>
                        <a href={`#/projects/${project.id}`}>{project.name}</a>
                        <Flex align="center" gap="small" wrap>
                          <Tag icon={<BranchesOutlined />}>{project.defaultBranch}</Tag>
                          <Typography.Text type="secondary">created {formatDate(project.createdAt)}</Typography.Text>
                        </Flex>
                      </Flex>
                    )}
                  />
                )}
                {visibleProjects && visibleProjects.length > pageSize && (
                  <Flex justify="end" style={{ marginTop: token.margin }}>
                    <Pagination current={page} pageSize={pageSize} total={visibleProjects.length} showSizeChanger={false} onChange={setPage} />
                  </Flex>
                )}
              </Card>
            ),
          },
          {
            key: 'create',
            label: 'Create project',
            children: (
              <Card title="Create a project">
                <Form form={form} layout="vertical" onFinish={(values: { name: string }) => void create(values)}>
                  <Form.Item
                    label="New project"
                    name="name"
                    rules={[
                      { required: true, message: 'Enter a project name.' },
                      { min: 2, max: 80, message: 'Use 2 to 80 characters.' },
                    ]}
                  >
                    <Input ref={nameRef} placeholder="Payments service" maxLength={80} />
                  </Form.Item>
                  <Button type="primary" htmlType="submit" icon={<PlusOutlined />} loading={pending}>
                    Create project
                  </Button>
                </Form>
              </Card>
            ),
          },
        ]}
      />
    </section>
  );
}
