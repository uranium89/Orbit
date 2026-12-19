import type { UserDto } from '@orbit/contracts';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { api } from './api';
import './styles.css';
import { LoginPage } from './pages/LoginPage';
import { ProjectPage } from './pages/ProjectPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { RunPage } from './pages/RunPage';
import { navigate, useRoute } from './router';

function App() {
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
      <main>
        <p className="muted" role="status">
          Checking your session…
        </p>
      </main>
    );
  if (user === null) return <LoginPage onLogin={setUser} />;

  return (
    <>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <header className="app-bar">
        <a className="wordmark" href="#/projects">
          Orbit
        </a>
        <nav aria-label="Account">
          <span className="muted">{user.email}</span>
          <button className="secondary" onClick={() => void logout()}>
            Sign out
          </button>
        </nav>
      </header>
      <main id="main-content" tabIndex={-1}>
        {route.name === 'projects' && <ProjectsPage />}
        {route.name === 'project' && <ProjectPage projectId={route.id} />}
        {route.name === 'run' && <RunPage runId={route.id} currentUserId={user.id} />}
      </main>
    </>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('The web root element is missing.');
createRoot(root).render(<App />);
