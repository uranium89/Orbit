import type { ProjectDto } from '@orbit/contracts';
import { GitBranch, LayoutGrid, ArrowLeft, ArrowRight, FolderGit2, Plus, RefreshCw, Search } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';

import { api, errorMessage } from '../api';
import { NEW_PROJECT_EVENT, consumeNewProjectRequest } from '../app-commands';
import { formatDate } from '../format';
import { EmptyState, PageHeader, StatTile } from '../components/PageHeader.tsx';
import { Alert, AlertTitle } from '../components/ui/alert.tsx';
import { Badge } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card.tsx';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog.tsx';
import { Input } from '../components/ui/input.tsx';
import { Label } from '../components/ui/label.tsx';
import { Skeleton } from '../components/ui/skeleton.tsx';

const pageSize = 8;

export function ProjectsPage() {
  const [projects, setProjects] = useState<ProjectDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(1);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const nameRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      setProjects((await api.projects()).projects);
      setError(null);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }, []);

  useEffect(() => {
    // Initial fetch on mount; the loader owns the async state updates.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  // A palette command can ask for the create form even before this page mounts.
  useEffect(() => {
    const onRequest = () => {
      if (consumeNewProjectRequest()) setCreateOpen(true);
    };
    window.addEventListener(NEW_PROJECT_EVENT, onRequest);
    onRequest();
    return () => window.removeEventListener(NEW_PROJECT_EVENT, onRequest);
  }, []);

  useEffect(() => {
    if (!createOpen) return;
    const frame = requestAnimationFrame(() => nameRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [createOpen]);

  const visibleProjects = useMemo(() => {
    if (!projects) return null;
    const normalized = filter.trim().toLowerCase();
    const matches = normalized ? projects.filter((project) => `${project.name} ${project.defaultBranch}`.toLowerCase().includes(normalized)) : [...projects];
    // Newest first, so a project created from the dialog is always on page one.
    return matches.sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime());
  }, [projects, filter]);

  const pageCount = Math.max(1, Math.ceil((visibleProjects?.length ?? 0) / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pagedProjects = visibleProjects?.slice((currentPage - 1) * pageSize, currentPage * pageSize) ?? [];

  const newest = useMemo(
    () =>
      projects?.reduce<ProjectDto | null>(
        (latest, project) => (latest === null || new Date(project.createdAt) > new Date(latest.createdAt) ? project : latest),
        null,
      ) ?? null,
    [projects],
  );
  const branchCount = useMemo(() => new Set(projects?.map((project) => project.defaultBranch) ?? []).size, [projects]);

  async function create(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 2 || trimmed.length > 80) {
      setError('Use a project name between 2 and 80 characters.');
      return;
    }
    setPending(true);
    setError(null);
    try {
      await api.createProject(trimmed);
      setName('');
      setCreateOpen(false);
      setPage(1);
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-labelledby="projects-title" className="grid grid-cols-1 gap-5">
      <PageHeader
        title={<span id="projects-title">Projects</span>}
        description="Each project owns one managed repository. Runs branch from main and wait for your approval."
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus aria-hidden />
            New project
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Projects you can access" value={projects?.length ?? '–'} icon={<LayoutGrid />} />
        <StatTile label="Managed repositories" value={projects?.length ?? '–'} hint="One repository per project" icon={<FolderGit2 />} />
        <StatTile label="Default branches in use" value={branchCount} icon={<GitBranch />} />
        <StatTile
          label="Newest project"
          value={newest ? <span className="block truncate text-base">{newest.name}</span> : 'None yet'}
          hint={newest ? formatDate(newest.createdAt) : undefined}
        />
      </div>

      {error && (
        <div id="projects-error">
          <Alert variant="error" className="items-center">
            <AlertTitle className="col-start-1 flex flex-wrap items-center justify-between gap-2">
              <span>{error}</span>
              <Button variant="outline" size="sm" onClick={() => void load()}>
                <RefreshCw aria-hidden />
                Try again
              </Button>
            </AlertTitle>
          </Alert>
        </div>
      )}

      <Card>
        <CardHeader className="flex-row items-center justify-between gap-3 border-b border-border pb-4">
          <div>
            <CardTitle>
              <h2 className="text-base font-semibold">All projects</h2>
            </CardTitle>
            <CardDescription className="mt-1">Choose a project to write stories and follow runs.</CardDescription>
          </div>
          {projects && <Badge variant="secondary">{filter.trim() ? `${visibleProjects?.length ?? 0} of ${projects.length}` : projects.length} total</Badge>}
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4">
          <div className="relative">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Filter projects"
              placeholder="Filter by project name or branch"
              value={filter}
              onChange={(event) => {
                setFilter(event.target.value);
                setPage(1);
              }}
              className="pl-9"
            />
          </div>

          {projects === null ? (
            <div role="status" aria-live="polite" className="grid grid-cols-1 gap-2">
              <span className="sr-only">Loading projects…</span>
              {Array.from({ length: 3 }, (_, index) => (
                <Skeleton key={index} className="h-12 w-full" />
              ))}
            </div>
          ) : visibleProjects && visibleProjects.length === 0 ? (
            <EmptyState
              title={filter.trim() ? `No projects match “${filter.trim()}”.` : 'No projects yet.'}
              description={filter.trim() ? 'Try a different name or branch.' : 'Create one to give runs a repository.'}
              icon={<FolderGit2 />}
              action={
                !filter.trim() ? (
                  <Button size="sm" onClick={() => setCreateOpen(true)}>
                    <Plus aria-hidden />
                    New project
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <ul className="divide-y divide-border">
              {pagedProjects.map((project) => (
                <li key={project.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <a
                    href={`#/projects/${project.id}`}
                    className="group inline-flex min-w-0 items-center gap-2 font-medium text-foreground outline-none hover:text-brand focus-visible:ring-[3px] focus-visible:ring-ring/45"
                  >
                    <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent text-accent-foreground">
                      <FolderGit2 className="size-4" />
                    </span>
                    <span className="min-w-0 truncate group-hover:underline">{project.name}</span>
                  </a>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className="gap-1">
                      <GitBranch aria-hidden />
                      {project.defaultBranch}
                    </Badge>
                    <span className="text-xs text-muted-foreground">created {formatDate(project.createdAt)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {visibleProjects && visibleProjects.length > pageSize && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
              <span className="text-xs text-muted-foreground">
                Page {currentPage} of {pageCount}
              </span>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>
                  <ArrowLeft aria-hidden />
                  Previous
                </Button>
                <Button variant="outline" size="sm" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>
                  Next
                  <ArrowRight aria-hidden />
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create a project</DialogTitle>
            <DialogDescription>A project owns one managed git repository and the stories dispatched from it.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(event) => void create(event)} className="grid grid-cols-1 gap-4">
            <div className="grid gap-1.5">
              <Label htmlFor="project-name">New project</Label>
              <Input
                ref={nameRef}
                id="project-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Payments service"
                maxLength={80}
                minLength={2}
                required
              />
              <p className="text-xs text-muted-foreground">Use 2 to 80 characters. The repository is created on the default branch.</p>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                <Plus aria-hidden />
                {pending ? 'Creating…' : 'Create project'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
