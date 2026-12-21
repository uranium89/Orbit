import { PlayCircle, RefreshCw } from 'lucide-react';

import { StatusBadge } from '../components/StatusBadge.tsx';
import { EmptyState, PageHeader } from '../components/PageHeader.tsx';
import { formatDate, shortSha } from '../format';
import { Alert, AlertTitle } from '../components/ui/alert.tsx';
import { Badge } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card.tsx';
import { Skeleton } from '../components/ui/skeleton.tsx';
import { useProjectData } from './project-data';

/** Runs page: every dispatched run for the project, linked to its detail page. */
export function ProjectRunsPage({ projectId }: { projectId: string }) {
  const { project, runs, error, reload } = useProjectData(projectId);

  return (
    <section aria-labelledby="runs-title" className="grid grid-cols-1 gap-5">
      <div>
        <a
          href={`#/projects/${projectId}`}
          className="inline-flex items-center gap-1 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/45"
        >
          ← Project overview
        </a>
      </div>

      <PageHeader
        title={<span id="runs-title">Runs</span>}
        description={
          <>
            Every dispatched run for <span className="font-medium wrap-anywhere text-foreground">{project?.name ?? 'this project'}</span>, newest first.
          </>
        }
        actions={
          <Button variant="outline" onClick={() => void reload()}>
            <RefreshCw aria-hidden />
            Refresh
          </Button>
        }
      />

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
        {runs ? `${runs.length} runs loaded.` : error ? 'The runs could not be loaded.' : 'Loading runs…'}
      </p>

      <Card>
        <CardHeader className="flex-row items-center justify-between border-b border-border pb-4">
          <CardTitle>
            <h2 className="text-base font-semibold">Runs</h2>
          </CardTitle>
          {runs && <Badge variant="secondary">{runs.length}</Badge>}
        </CardHeader>
        <CardContent className="pt-1">
          {runs === null ? (
            <div className="grid grid-cols-1 gap-2 py-2" role="status" aria-live="polite">
              <span className="sr-only">Loading runs…</span>
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : runs.length === 0 ? (
            <EmptyState
              title="No runs yet."
              description="Dispatch a story to start one."
              icon={<PlayCircle />}
              action={
                <Button asChild variant="outline" size="sm">
                  <a href={`#/projects/${projectId}/stories`}>Go to stories</a>
                </Button>
              }
            />
          ) : (
            <div className="run-list divide-y divide-border">
              {runs.map((run) => (
                <div key={run.id} className="py-3">
                  <a className="run-link block rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/45" href={`#/runs/${run.id}`}>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={run.status} />
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{shortSha(run.commitSha)}</code>
                      <span className="text-sm text-muted-foreground wrap-anywhere">{run.branchName}</span>
                      <span className="text-sm text-muted-foreground">
                        attempt {run.attempt} of {run.maxAttempts}
                      </span>
                      {run.error && <Badge variant="danger">retry or failure recorded</Badge>}
                      <span className="text-sm text-muted-foreground">{formatDate(run.createdAt)}</span>
                    </div>
                  </a>
                  {run.error && <p className="mt-1.5 text-sm text-destructive wrap-anywhere">{run.error}</p>}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
