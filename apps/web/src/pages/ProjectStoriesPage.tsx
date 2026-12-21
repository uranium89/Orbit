import type { StoryDto } from '@orbit/contracts';
import { BookOpen, ChevronDown, PlayCircle, Plus, RefreshCw, ShieldCheck } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';

import { api, errorMessage } from '../api';
import { EmptyState, PageHeader } from '../components/PageHeader.tsx';
import { formatDate, newIdempotencyKey } from '../format';
import { navigate } from '../router';
import { Alert, AlertDescription, AlertTitle } from '../components/ui/alert.tsx';
import { Badge } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card.tsx';
import { Input } from '../components/ui/input.tsx';
import { Label } from '../components/ui/label.tsx';
import { Skeleton } from '../components/ui/skeleton.tsx';
import { Textarea } from '../components/ui/textarea.tsx';
import { useProjectData } from './project-data';

interface StoryDraft {
  title: string;
  description: string;
  acceptanceCriteria: string;
}

/** Stories page: the full list, the create form, the pre-dispatch guidance and dispatch. */
export function ProjectStoriesPage({ projectId }: { projectId: string }) {
  const { project, stories, gates, error, reload } = useProjectData(projectId);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingStory, setPendingStory] = useState<string | null>(null);
  const [savingStory, setSavingStory] = useState(false);
  const dispatchKeys = useRef(new Map<string, string>());
  const titleRef = useRef<HTMLInputElement>(null);

  async function createStory(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const values: StoryDraft = {
      title: String(form.get('title') ?? '').trim(),
      description: String(form.get('description') ?? '').trim(),
      acceptanceCriteria: String(form.get('acceptanceCriteria') ?? '').trim(),
    };
    setSavingStory(true);
    setActionError(null);
    try {
      await api.createStory(projectId, values);
      formElement.reset();
      await reload();
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setSavingStory(false);
    }
  }

  async function dispatch(story: StoryDto): Promise<void> {
    setPendingStory(story.id);
    setActionError(null);
    const key = dispatchKeys.current.get(story.id) ?? newIdempotencyKey('dispatch');
    dispatchKeys.current.set(story.id, key);
    try {
      const result = await api.dispatch(story.id, key);
      dispatchKeys.current.delete(story.id);
      navigate(`/runs/${result.run.id}`);
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setPendingStory(null);
    }
  }

  const visibleError = error ?? actionError;

  return (
    <section aria-labelledby="stories-title" className="grid grid-cols-1 gap-5">
      <div>
        <a
          href={`#/projects/${projectId}`}
          className="inline-flex items-center gap-1 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/45"
        >
          ← Project overview
        </a>
      </div>

      <PageHeader
        title={<span id="stories-title">Stories</span>}
        description={
          <>
            Write and dispatch the work for <span className="font-medium wrap-anywhere text-foreground">{project?.name ?? 'this project'}</span>. A story
            becomes a run.
          </>
        }
        actions={
          <Button onClick={() => requestAnimationFrame(() => titleRef.current?.focus())}>
            <Plus aria-hidden />
            New story
          </Button>
        }
      />

      <Alert variant="info">
        <ShieldCheck aria-hidden />
        <AlertTitle>Scaffold and gate expectations</AlertTitle>
        <AlertDescription className="grid grid-cols-1 gap-2">
          <p>Gates run from the reviewed base commit and cannot be changed by an agent run. Name the exact files to create or edit in the story.</p>
          {gates ? (
            <ul className="gate-expectations grid gap-1 pl-0">
              {gates.map((gate) => (
                <li key={gate.id} className="flex flex-wrap items-baseline gap-2">
                  <code className="rounded bg-background/70 px-1.5 py-0.5 font-mono text-xs">{gate.id}</code>
                  <span className="font-mono text-xs">{gate.command}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p>No .orbit.yml gates are readable on the default branch.</p>
          )}
          <p>The default security gate reads agent.js, so a docs-only story fails it. A run that changes no file fails before gates or review.</p>
        </AlertDescription>
      </Alert>

      {visibleError && (
        <Alert variant="error">
          <AlertTitle className="flex flex-wrap items-center justify-between gap-2">
            <span>{visibleError}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setActionError(null);
                void reload();
              }}
            >
              <RefreshCw aria-hidden />
              Try again
            </Button>
          </AlertTitle>
        </Alert>
      )}

      <p className="sr-only" role="status" aria-live="polite">
        {pendingStory ? 'Dispatching a run…' : stories ? `${stories.length} stories loaded.` : error ? 'The stories could not be loaded.' : 'Loading stories…'}
      </p>

      <div className="project-grid">
        <Card>
          <CardHeader className="flex-row items-center justify-between border-b border-border pb-4">
            <CardTitle>
              <h2 className="text-base font-semibold">Stories</h2>
            </CardTitle>
            {stories && <Badge variant="secondary">{stories.length}</Badge>}
          </CardHeader>
          <CardContent className="pt-1">
            {stories === null ? (
              <div className="grid grid-cols-1 gap-2 py-2" role="status" aria-live="polite">
                <span className="sr-only">Loading stories…</span>
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-16 w-full" />
              </div>
            ) : stories.length === 0 ? (
              <EmptyState title="No stories yet." description="Write the first one beside this list." icon={<BookOpen />} />
            ) : (
              <ul className="divide-y divide-border">
                {stories.map((story) => (
                  <li key={story.id} className="story grid gap-2 py-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="min-w-0 text-sm font-semibold wrap-anywhere">{story.title}</h3>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void dispatch(story)}
                        disabled={pendingStory !== null}
                        aria-busy={pendingStory === story.id}
                      >
                        <PlayCircle aria-hidden />
                        Dispatch run
                      </Button>
                    </div>
                    <p className="text-sm text-muted-foreground wrap-anywhere">{story.description}</p>
                    <p className="text-xs text-muted-foreground">created {formatDate(story.createdAt)}</p>
                    <details className="group text-sm">
                      <summary className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-muted-foreground">
                        <ChevronDown aria-hidden className="size-3.5 transition-transform group-open:rotate-180" />
                        Refined story
                      </summary>
                      <pre className="payload mt-2" tabIndex={0}>
                        {story.refinedStory}
                      </pre>
                    </details>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="border-b border-border pb-4">
            <CardTitle>
              <h2 className="text-base font-semibold">New story</h2>
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-4">
            <form onSubmit={(event) => void createStory(event)} className="grid grid-cols-1 gap-4">
              <div className="grid gap-1.5">
                <Label htmlFor="story-title">Title</Label>
                <Input ref={titleRef} id="story-title" name="title" minLength={3} maxLength={160} required />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="story-description">Description</Label>
                <Textarea
                  id="story-description"
                  name="description"
                  rows={4}
                  minLength={10}
                  maxLength={10_000}
                  required
                  placeholder="Create agent.js exporting deliver(value) and agent.test.js covering it with node --test."
                />
                <p className="text-xs text-muted-foreground">Name the exact files or modules to create or edit, and the behavior you expect.</p>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="story-criteria">Acceptance criteria</Label>
                <Textarea
                  id="story-criteria"
                  name="acceptanceCriteria"
                  rows={3}
                  minLength={3}
                  maxLength={10_000}
                  required
                  placeholder="agent.js exists, agent.test.js passes under node --test, and the security gate reads agent.js without error."
                />
                <p className="text-xs text-muted-foreground">Write criteria the project gates can verify, and say which artifacts must exist.</p>
              </div>
              <Button type="submit" disabled={savingStory} className="justify-self-start">
                <Plus aria-hidden />
                {savingStory ? 'Creating…' : 'Create story'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
