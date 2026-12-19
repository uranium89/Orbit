import type { ProjectDto, RunDto, StoryDto } from '@orbit/contracts';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';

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
  const [project, setProject] = useState<ProjectDto | null>(null);
  const [stories, setStories] = useState<StoryDto[] | null>(null);
  const [runs, setRuns] = useState<RunDto[] | null>(null);
  const [draft, setDraft] = useState<StoryDraft>(emptyDraft);
  const [error, setError] = useState<string | null>(null);
  const [pendingStory, setPendingStory] = useState<string | null>(null);
  const [savingStory, setSavingStory] = useState(false);
  const dispatchKeys = useRef(new Map<string, string>());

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
    void load();
  }, [load]);

  async function createStory(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSavingStory(true);
    setError(null);
    try {
      await api.createStory(projectId, draft);
      setDraft(emptyDraft);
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
      <header className="page-head">
        <a className="back-link" href="#/projects">
          All projects
        </a>
        <h1 id="project-title">{project?.name ?? 'Project'}</h1>
        <p className="muted">A story becomes a run. The worker isolates the change, runs the gates and leaves the evidence for you.</p>
      </header>

      {error && (
        <div>
          <p className="form-error" role="alert">
            {error}
          </p>
          <button className="secondary" onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}
      <p className="sr-only" role="status" aria-live="polite">
        {pendingStory ? 'Dispatching a run…' : stories ? `${stories.length} stories and ${runs?.length ?? 0} runs loaded.` : 'Loading the project…'}
      </p>

      <div className="project-grid">
        <section className="panel" aria-labelledby="stories-title">
          <h2 id="stories-title">Stories</h2>
          {stories === null ? (
            <p className="muted" role="status">
              Loading stories…
            </p>
          ) : stories.length === 0 ? (
            <p className="muted">No stories yet. Write the first one below.</p>
          ) : (
            <ul className="story-list">
              {stories.map((story) => (
                <li key={story.id} className="story">
                  <div className="story-head">
                    <h3>{story.title}</h3>
                    <button className="secondary" onClick={() => void dispatch(story)} disabled={pendingStory !== null}>
                      {pendingStory === story.id ? 'Dispatching…' : 'Dispatch run'}
                    </button>
                  </div>
                  <p className="muted">{story.description}</p>
                  <details>
                    <summary>Refined story</summary>
                    <pre className="payload">{story.refinedStory}</pre>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel" aria-labelledby="new-story-title">
          <h2 id="new-story-title">New story</h2>
          <form className="stack" onSubmit={(event) => void createStory(event)}>
            <div className="field">
              <label htmlFor="story-title">Title</label>
              <input
                id="story-title"
                value={draft.title}
                onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                minLength={3}
                maxLength={160}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="story-description">Description</label>
              <textarea
                id="story-description"
                value={draft.description}
                onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                minLength={10}
                maxLength={10_000}
                rows={4}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="story-criteria">Acceptance criteria</label>
              <textarea
                id="story-criteria"
                value={draft.acceptanceCriteria}
                onChange={(event) => setDraft({ ...draft, acceptanceCriteria: event.target.value })}
                minLength={3}
                maxLength={10_000}
                rows={3}
                required
              />
            </div>
            <button type="submit" className="primary" disabled={savingStory}>
              {savingStory ? 'Saving…' : 'Create story'}
            </button>
          </form>
        </section>
      </div>

      <section className="panel" aria-labelledby="runs-title">
        <h2 id="runs-title">Runs</h2>
        {runs === null ? (
          <p className="muted" role="status">
            Loading runs…
          </p>
        ) : runs.length === 0 ? (
          <p className="muted">No runs yet. Dispatch a story to start one.</p>
        ) : (
          <ul className="run-list">
            {runs.map((run) => (
              <li key={run.id}>
                <a className="run-link" href={`#/runs/${run.id}`}>
                  <StatusBadge status={run.status} />
                  <span className="mono">{shortSha(run.commitSha)}</span>
                  <span className="muted">{run.branchName}</span>
                  <span className="muted">
                    attempt {run.attempt} of {run.maxAttempts}
                  </span>
                  {run.error && <span className="badge badge-danger">retry or failure recorded</span>}
                  <span className="muted">{formatDate(run.createdAt)}</span>
                </a>
                {run.error && <p className="form-error">{run.error}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </section>
  );
}
