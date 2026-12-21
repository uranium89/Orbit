import type { OrbitConfig, ProjectDto, RunDto, StoryDto } from '@orbit/contracts';
import { BookOpen, ChevronDown, GitBranch, PlayCircle, Plus, RefreshCw, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';

import { api, errorMessage } from '../api';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { EmptyState, PageHeader, StatTile } from '../components/PageHeader.tsx';
import { formatDate, newIdempotencyKey, shortSha } from '../format';
import { navigate } from '../router';
import { Alert, AlertDescription, AlertTitle } from '../components/ui/alert.tsx';
import { Badge } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card.tsx';
import { Input } from '../components/ui/input.tsx';
import { Label } from '../components/ui/label.tsx';
import { Skeleton } from '../components/ui/skeleton.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs.tsx';
import { Textarea } from '../components/ui/textarea.tsx';

interface StoryDraft {
  title: string;
  description: string;
  acceptanceCriteria: string;
}

type ProjectTab = 'stories' | 'runs';

export function ProjectPage({ projectId }: { projectId: string }) {
  const [project, setProject] = useState<ProjectDto | null>(null);
  const [stories, setStories] = useState<StoryDto[] | null>(null);
  const [runs, setRuns] = useState<RunDto[] | null>(null);
  const [gates, setGates] = useState<OrbitConfig['gates'] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingStory, setPendingStory] = useState<string | null>(null);
  const [savingStory, setSavingStory] = useState(false);
  const [tab, setTab] = useState<ProjectTab>('stories');
  const dispatchKeys = useRef(new Map<string, string>());
  const titleRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const [projects, storyList, runList, config] = await Promise.all([
        api.projects(),
        api.stories(projectId),
        api.runs(projectId),
        // The gate contract is guidance, not a reason to hide the project.
        api.projectConfig(projectId).catch(() => null),
      ]);
      setProject(projects.projects.find((entry) => entry.id === projectId) ?? null);
      setStories(storyList.stories);
      setRuns(runList.runs);
      setGates(config?.config.gates ?? null);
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
    setError(null);
    try {
      await api.createStory(projectId, values);
      formElement.reset();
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

  const latestRun = runs?.[0] ?? null;

  return (
    <section aria-labelledby="project-title" className="grid grid-cols-1 gap-5">
      <div>
        <a
          href="#/projects"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/45"
        >
          ← All projects
        </a>
      </div>

      <PageHeader
        title={<span id="project-title">{project?.name ?? 'Project'}</span>}
        description="A story becomes a run. The worker isolates the change, runs the gates and leaves the evidence for you."
        actions={
          <Button
            onClick={() => {
              setTab('stories');
              requestAnimationFrame(() => titleRef.current?.focus());
            }}
          >
            <Plus aria-hidden />
            New story
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Stories" value={stories?.length ?? '–'} icon={<BookOpen />} />
        <StatTile label="Runs" value={runs?.length ?? '–'} icon={<PlayCircle />} />
        <StatTile label="Gates configured" value={gates?.length ?? '–'} icon={<ShieldCheck />} />
        <StatTile
          label="Latest run"
          value={latestRun ? <StatusBadge status={latestRun.status} /> : <span className="text-base font-normal text-muted-foreground">No runs yet</span>}
          hint={latestRun ? formatDate(latestRun.createdAt) : undefined}
        />
      </div>

      <Card>
        <CardHeader className="border-b border-border pb-4">
          <CardTitle>
            <h2 className="text-base font-semibold">Project overview</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 pt-4 sm:grid-cols-3">
          <div className="min-w-0">
            <div className="text-xs text-muted-foreground">Repository</div>
            <div className="mt-1 truncate text-sm font-medium">{project?.name ?? 'Loading…'}</div>
          </div>
          <div className="min-w-0">
            <div className="text-xs text-muted-foreground">Default branch</div>
            <div className="mt-1 flex items-center gap-1.5 text-sm font-medium">
              <GitBranch aria-hidden className="size-3.5 text-muted-foreground" />
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{project?.defaultBranch ?? '…'}</code>
            </div>
          </div>
          <div className="min-w-0">
            <div className="text-xs text-muted-foreground">Created</div>
            <div className="mt-1 text-sm font-medium">{project ? formatDate(project.createdAt) : '…'}</div>
          </div>
        </CardContent>
      </Card>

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

      {error && (
        <Alert variant="error">
          <AlertTitle className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <Button variant="outline" size="sm" onClick={() => void load()}>
              <RefreshCw aria-hidden />
              Try again
            </Button>
          </AlertTitle>
        </Alert>
      )}

      <p className="sr-only" role="status" aria-live="polite">
        {pendingStory ? 'Dispatching a run…' : stories ? `${stories.length} stories and ${runs?.length ?? 0} runs loaded.` : 'Loading the project…'}
      </p>

      <Tabs value={tab} onValueChange={(value) => setTab(value as ProjectTab)}>
        <TabsList aria-label="Project sections">
          <TabsTrigger value="stories">Stories</TabsTrigger>
          <TabsTrigger value="runs">Runs</TabsTrigger>
        </TabsList>

        <TabsContent value="stories">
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
                  <div className="grid grid-cols-1 gap-2 py-2">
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
                        <p className="text-sm text-muted-foreground">{story.description}</p>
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
        </TabsContent>

        <TabsContent value="runs">
          <Card>
            <CardHeader className="flex-row items-center justify-between border-b border-border pb-4">
              <CardTitle>
                <h2 className="text-base font-semibold">Runs</h2>
              </CardTitle>
              {runs && <Badge variant="secondary">{runs.length}</Badge>}
            </CardHeader>
            <CardContent className="pt-1">
              {runs === null ? (
                <div className="grid grid-cols-1 gap-2 py-2">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ) : runs.length === 0 ? (
                <EmptyState title="No runs yet." description="Dispatch a story to start one." icon={<PlayCircle />} />
              ) : (
                <div className="run-list divide-y divide-border">
                  {runs.map((run) => (
                    <div key={run.id} className="py-3">
                      <a className="run-link block rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/45" href={`#/runs/${run.id}`}>
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge status={run.status} />
                          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{shortSha(run.commitSha)}</code>
                          <span className="text-sm text-muted-foreground">{run.branchName}</span>
                          <span className="text-sm text-muted-foreground">
                            attempt {run.attempt} of {run.maxAttempts}
                          </span>
                          {run.error && <Badge variant="danger">retry or failure recorded</Badge>}
                          <span className="text-sm text-muted-foreground">{formatDate(run.createdAt)}</span>
                        </div>
                      </a>
                      {run.error && <p className="mt-1.5 text-sm text-destructive">{run.error}</p>}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </section>
  );
}
