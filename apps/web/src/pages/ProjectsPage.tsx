import type { ProjectDto } from '@orbit/contracts';
import { useCallback, useEffect, useState, type FormEvent } from 'react';

import { api, errorMessage } from '../api';
import { formatDate } from '../format';

export function ProjectsPage() {
  const [projects, setProjects] = useState<ProjectDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [pending, setPending] = useState(false);

  const load = useCallback(async () => {
    try {
      setProjects((await api.projects()).projects);
      setError(null);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function create(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await api.createProject(name.trim());
      setName('');
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-labelledby="projects-title">
      <header className="page-head">
        <h1 id="projects-title">Projects</h1>
        <p className="muted">Each project owns one managed repository. Runs branch from main and wait for your approval.</p>
      </header>

      <form className="inline-form" onSubmit={(event) => void create(event)} aria-describedby={error ? 'projects-error' : undefined}>
        <label htmlFor="project-name">New project</label>
        <input
          id="project-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          minLength={2}
          maxLength={80}
          placeholder="Payments service"
          required
        />
        <button type="submit" className="primary" disabled={pending}>
          {pending ? 'Creating…' : 'Create project'}
        </button>
      </form>

      {error && (
        <div id="projects-error">
          <p className="form-error" role="alert">
            {error}
          </p>
          <button className="secondary" onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}

      {projects === null ? (
        <p className="muted" role="status">
          Loading projects…
        </p>
      ) : projects.length === 0 ? (
        <p className="empty">No projects yet. Create one above to give runs a repository.</p>
      ) : (
        <ul className="project-list">
          {projects.map((project) => (
            <li key={project.id}>
              <a className="project-link" href={`#/projects/${project.id}`}>
                <span className="project-name">{project.name}</span>
                <span className="muted">
                  on {project.defaultBranch}, created {formatDate(project.createdAt)}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
