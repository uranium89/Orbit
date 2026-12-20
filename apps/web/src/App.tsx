import type { UserDto } from '@orbit/contracts';
import { Flex, Spin, Typography } from 'antd';
import { useEffect, useState } from 'react';

import { api } from './api';
import { AppShell } from './components/AppShell';
import { SkipLink } from './components/SkipLink';
import { LoginPage } from './pages/LoginPage';
import { ProjectPage } from './pages/ProjectPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { RunPage } from './pages/RunPage';
import { navigate, useRoute } from './router';

export function App() {
  const route = useRoute();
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
      <AppShell user={user} route={route} onLogout={logout}>
        {route.name === 'projects' && <ProjectsPage />}
        {route.name === 'project' && <ProjectPage projectId={route.id} />}
        {route.name === 'run' && <RunPage runId={route.id} currentUserId={user.id} />}
      </AppShell>
    </>
  );
}
