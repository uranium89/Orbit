import type { UserDto } from '@orbit/contracts';
import { useEffect, useState } from 'react';

import { api } from './api';
import { AppShell } from './components/AppShell.tsx';
import { SkipLink } from './components/SkipLink.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { ProjectPage } from './pages/ProjectPage.tsx';
import { ProjectRunsPage } from './pages/ProjectRunsPage.tsx';
import { ProjectStoriesPage } from './pages/ProjectStoriesPage.tsx';
import { ProjectsPage } from './pages/ProjectsPage.tsx';
import { RunPage } from './pages/RunPage.tsx';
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
      <div className="grid min-h-dvh place-items-center bg-background" role="status" aria-live="polite">
        <div className="flex items-center gap-3 text-sm text-muted-foreground">
          <span aria-hidden className="size-5 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-brand" />
          Checking your session…
        </div>
      </div>
    );
  if (user === null) return <LoginPage onLogin={setUser} />;

  return (
    <>
      <SkipLink />
      <AppShell user={user} route={route} onLogout={logout}>
        {route.name === 'projects' && <ProjectsPage />}
        {route.name === 'project' && <ProjectPage projectId={route.id} />}
        {route.name === 'projectStories' && <ProjectStoriesPage projectId={route.id} />}
        {route.name === 'projectRuns' && <ProjectRunsPage projectId={route.id} />}
        {route.name === 'run' && <RunPage runId={route.id} currentUserId={user.id} />}
      </AppShell>
    </>
  );
}
