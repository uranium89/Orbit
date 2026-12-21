import { BookOpen, GitBranch, PlayCircle, RefreshCw, ShieldCheck } from 'lucide-react';

import { StatusBadge } from '../components/StatusBadge.tsx';
import { PageHeader, StatTile } from '../components/PageHeader.tsx';
import { formatDate } from '../format';
import { Alert, AlertDescription, AlertTitle } from '../components/ui/alert.tsx';
import { Button } from '../components/ui/button.tsx';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card.tsx';
import { useProjectData } from './project-data';

/**
 * Project overview: identity, configuration, counts and the way into the two
 * work surfaces. Stories and runs live on their own routes.
 */
export function ProjectPage({ projectId }: { projectId: string }) {
  const { project, stories, runs, gates, error, reload } = useProjectData(projectId);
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
        description="Project overview. Stories hold the work; runs hold the evidence and wait for your approval."
        actions={
          <Button asChild>
            <a href={`#/projects/${projectId}/stories`}>
              <BookOpen aria-hidden />
              New story
            </a>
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
            <h2 className="text-base font-semibold">Project details</h2>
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
          <p>
            Gates run from the reviewed base commit and cannot be changed by an agent run.{' '}
            {gates ? `${gates.length} gates are configured in .orbit.yml.` : 'No .orbit.yml gates are readable on the default branch.'}
          </p>
          {gates && gates.length > 0 && <p className="font-mono text-xs break-words">{gates.map((gate) => gate.id).join(' · ')}</p>}
          <p>
            The full guidance, including what the default security gate reads, is on the{' '}
            <a href={`#/projects/${projectId}/stories`} className="font-medium underline underline-offset-2">
              Stories page
            </a>{' '}
            before you dispatch.
          </p>
        </AlertDescription>
      </Alert>

      {error && (
        <Alert variant="error">
          <AlertTitle className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <Button variant="outline" size="sm" onClick={() => void reload()}>
              <RefreshCw aria-hidden />
              Try again
            </Button>
          </AlertTitle>
        </Alert>
      )}

      <p className="sr-only" role="status" aria-live="polite">
        {error ? 'The project could not be loaded.' : stories && runs ? `${stories.length} stories and ${runs.length} runs loaded.` : 'Loading the project…'}
      </p>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>
              <h2 className="flex items-center gap-2 text-base font-semibold">
                <BookOpen aria-hidden className="size-4 text-muted-foreground" />
                Stories
              </h2>
            </CardTitle>
            <CardDescription>Write a story, refine it and dispatch the run.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm text-muted-foreground">{stories?.length ?? '–'} stories</span>
            <Button asChild variant="outline" size="sm">
              <a href={`#/projects/${projectId}/stories`}>Open stories</a>
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              <h2 className="flex items-center gap-2 text-base font-semibold">
                <PlayCircle aria-hidden className="size-4 text-muted-foreground" />
                Runs
              </h2>
            </CardTitle>
            <CardDescription>Follow dispatched runs through gates, review and approval.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm text-muted-foreground">{runs?.length ?? '–'} runs</span>
            <Button asChild variant="outline" size="sm">
              <a href={`#/projects/${projectId}/runs`}>Open runs</a>
            </Button>
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
