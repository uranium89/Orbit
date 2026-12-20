import type { ProjectDto } from '@orbit/contracts';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { Alert, App as AntApp, Button, Card, Empty, Flex, Form, Input, Listy, Skeleton, Typography, theme as antdTheme } from 'antd';
import { useCallback, useEffect, useState } from 'react';

import { api, errorMessage } from '../api';
import { formatDate } from '../format';

export function ProjectsPage() {
  const { token } = antdTheme.useToken();
  const { message } = AntApp.useApp();
  const [projects, setProjects] = useState<ProjectDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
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

  async function create(values: { name: string }): Promise<void> {
    setPending(true);
    setError(null);
    try {
      await api.createProject(values.name.trim());
      form.resetFields();
      message.success('Project created.');
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-labelledby="projects-title">
      <Typography.Title level={1} id="projects-title">
        Projects
      </Typography.Title>
      <Typography.Paragraph type="secondary">Each project owns one managed repository. Runs branch from main and wait for your approval.</Typography.Paragraph>

      <Card style={{ marginBottom: token.margin }}>
        <Form form={form} layout="inline" onFinish={(values: { name: string }) => void create(values)} style={{ rowGap: token.marginSM }}>
          <Form.Item
            label="New project"
            name="name"
            rules={[
              { required: true, message: 'Enter a project name.' },
              { min: 2, max: 80, message: 'Use 2 to 80 characters.' },
            ]}
            style={{ flex: '1 1 280px' }}
          >
            <Input placeholder="Payments service" maxLength={80} />
          </Form.Item>
          <Form.Item>
            <Button type="primary" htmlType="submit" icon={<PlusOutlined />} loading={pending}>
              Create project
            </Button>
          </Form.Item>
        </Form>
      </Card>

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

      {projects === null ? (
        <Card role="status" aria-live="polite">
          <Skeleton active paragraph={{ rows: 3 }} title />
        </Card>
      ) : projects.length === 0 ? (
        <Empty description="No projects yet. Create one above to give runs a repository." />
      ) : (
        <Card>
          <Listy
            items={projects}
            rowKey="id"
            itemRender={(project) => (
              <Flex justify="space-between" align="center" gap="small" wrap style={{ padding: `${token.paddingXS}px 0` }}>
                <a href={`#/projects/${project.id}`}>{project.name}</a>
                <Typography.Text type="secondary">
                  on {project.defaultBranch}, created {formatDate(project.createdAt)}
                </Typography.Text>
              </Flex>
            )}
          />
        </Card>
      )}
    </section>
  );
}
