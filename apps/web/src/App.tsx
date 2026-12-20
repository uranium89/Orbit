import type { UserDto } from '@orbit/contracts';
import { LogoutOutlined } from '@ant-design/icons';
import { Button, Flex, Layout, Spin, Typography, theme as antdTheme } from 'antd';
import { useEffect, useState } from 'react';

import { api } from './api';
import { SkipLink } from './components/SkipLink';
import { LoginPage } from './pages/LoginPage';
import { ProjectPage } from './pages/ProjectPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { RunPage } from './pages/RunPage';
import { navigate, useRoute } from './router';

export function App() {
  const route = useRoute();
  const { token } = antdTheme.useToken();
  const [user, setUser] = useState<UserDto | null | undefined>(undefined);

  useEffect(() => {
    api
      .me()
      .then(({ user: current }) => setUser(current))
      .catch(() => setUser(null));
  }, []);

  async function logout(): Promise<void> {
    await api.logout().catch(() => undefined);
    setUser(null);
    navigate('/projects');
  }

  if (user === undefined)
    return (
      <Flex align="center" justify="center" gap="middle" style={{ minHeight: '100dvh' }} role="status" aria-live="polite">
        <Spin size="large" />
        <Typography.Text>Checking your session…</Typography.Text>
      </Flex>
    );
  if (user === null) return <LoginPage onLogin={setUser} />;

  return (
    <>
      <SkipLink />
      <Layout style={{ minHeight: '100dvh' }}>
        <Layout.Header>
          <Flex align="center" justify="space-between" gap="middle" wrap style={{ height: '100%' }}>
            <a href="#/projects" aria-label="Orbit home">
              <Typography.Text strong style={{ fontSize: token.fontSizeHeading4, color: token.colorText }}>
                Orbit
              </Typography.Text>
            </a>
            <nav aria-label="Account">
              <Flex align="center" gap="middle" wrap>
                <Typography.Text type="secondary" style={{ maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {user.email}
                </Typography.Text>
                <Button icon={<LogoutOutlined />} onClick={() => void logout()}>
                  Sign out
                </Button>
              </Flex>
            </nav>
          </Flex>
        </Layout.Header>
        <Layout.Content id="main-content" tabIndex={-1} style={{ width: '100%', maxWidth: 1120, margin: '0 auto', padding: token.padding }}>
          {route.name === 'projects' && <ProjectsPage />}
          {route.name === 'project' && <ProjectPage projectId={route.id} />}
          {route.name === 'run' && <RunPage runId={route.id} currentUserId={user.id} />}
        </Layout.Content>
      </Layout>
    </>
  );
}
