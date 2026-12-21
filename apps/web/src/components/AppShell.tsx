import type { ProjectDto, UserDto } from '@orbit/contracts';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  LayoutGrid,
  LogOut,
  Menu,
  MonitorPlay,
  PlayCircle,
  Search,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { api } from '../api';
import { cn } from '../lib/utils.ts';
import type { Route } from '../router';
import { CommandPalette } from './CommandPalette.tsx';
import { ThemeMenu } from './ThemeMenu.tsx';
import { Avatar, AvatarFallback } from './ui/avatar.tsx';
import { Button } from './ui/button.tsx';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from './ui/dropdown-menu.tsx';
import { Kbd } from './ui/command.tsx';
import { Separator } from './ui/separator.tsx';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from './ui/sheet.tsx';

function NavLink({
  href,
  active,
  icon,
  label,
  hint,
  collapsed = false,
  onNavigate,
}: {
  href: string;
  active: boolean;
  icon: ReactNode;
  label: string;
  hint?: string;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <a
      href={href}
      aria-current={active ? 'page' : undefined}
      onClick={onNavigate}
      title={collapsed ? label : undefined}
      className={cn(
        'group flex min-h-9 min-w-0 items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/45',
        active
          ? 'bg-sidebar-accent text-sidebar-accent-foreground shadow-[inset_2px_0_0_var(--brand)]'
          : 'text-sidebar-foreground/75 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground',
        collapsed && 'justify-center px-0',
      )}
    >
      <span aria-hidden className="shrink-0 [&_svg]:size-4">
        {icon}
      </span>
      {!collapsed && (
        <span className="min-w-0 flex-1">
          <span className="block truncate">{label}</span>
          {hint && <span className="block truncate text-xs font-normal text-muted-foreground">{hint}</span>}
        </span>
      )}
    </a>
  );
}

function NavGroup({ title, children, collapsed = false }: { title: string; children: ReactNode; collapsed?: boolean }) {
  return (
    <div className="grid grid-cols-1 gap-0.5">
      {!collapsed && <div className="px-2.5 pt-3 pb-1 text-[0.68rem] font-semibold tracking-wide text-muted-foreground uppercase">{title}</div>}
      {collapsed && <div className="mx-auto my-2 h-px w-6 bg-sidebar-border" aria-hidden />}
      {children}
    </div>
  );
}

function Brand({ collapsed }: { collapsed: boolean }) {
  return (
    <a
      href="#/projects"
      className={cn(
        'flex items-center gap-2.5 rounded-lg px-1.5 py-2 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/45',
        collapsed && 'justify-center',
      )}
    >
      <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand text-sm font-bold text-brand-foreground shadow-sm">
        O
      </span>
      {!collapsed && (
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-sidebar-foreground">Orbit</span>
          <span className="block truncate text-xs text-muted-foreground">Software factory</span>
        </span>
      )}
    </a>
  );
}

function Navigation({
  route,
  projectName,
  collapsed = false,
  onNavigate,
}: {
  route: Route;
  projectName?: string;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const projectId = route.name === 'project' || route.name === 'projectStories' || route.name === 'projectRuns' ? route.id : null;

  return (
    <nav aria-label="Primary" className="grid grid-cols-1 gap-1">
      <NavGroup title="Workspace" collapsed={collapsed}>
        <NavLink
          href="#/projects"
          active={route.name === 'projects'}
          icon={<LayoutGrid />}
          label="Projects"
          collapsed={collapsed}
          {...(onNavigate ? { onNavigate } : {})}
        />
      </NavGroup>
      {projectId && (
        <NavGroup title="Current" collapsed={collapsed}>
          <NavLink
            href={`#/projects/${projectId}`}
            active={route.name === 'project'}
            icon={<FolderOpen />}
            label={projectName ?? 'Project workspace'}
            collapsed={collapsed}
            {...(onNavigate ? { onNavigate } : {})}
          />
          <NavLink
            href={`#/projects/${projectId}/stories`}
            active={route.name === 'projectStories'}
            icon={<BookOpen />}
            label="Stories"
            collapsed={collapsed}
            {...(onNavigate ? { onNavigate } : {})}
          />
          <NavLink
            href={`#/projects/${projectId}/runs`}
            active={route.name === 'projectRuns'}
            icon={<PlayCircle />}
            label="Runs"
            collapsed={collapsed}
            {...(onNavigate ? { onNavigate } : {})}
          />
        </NavGroup>
      )}
      {route.name === 'run' && (
        <NavGroup title="Current" collapsed={collapsed}>
          <NavLink
            href={`#/runs/${route.id}`}
            active
            icon={<MonitorPlay />}
            label="Run monitoring"
            collapsed={collapsed}
            {...(onNavigate ? { onNavigate } : {})}
          />
        </NavGroup>
      )}
    </nav>
  );
}

type Crumb = { label: string; href?: string };

function Breadcrumbs({ route, projectName }: { route: Route; projectName?: string }) {
  const trail: Crumb[] =
    route.name === 'projects'
      ? [{ label: 'Projects' }]
      : route.name === 'project'
        ? [{ label: 'Projects', href: '#/projects' }, { label: projectName ?? 'Project' }]
        : route.name === 'projectStories'
          ? [{ label: 'Projects', href: '#/projects' }, { label: projectName ?? 'Project', href: `#/projects/${route.id}` }, { label: 'Stories' }]
          : route.name === 'projectRuns'
            ? [{ label: 'Projects', href: '#/projects' }, { label: projectName ?? 'Project', href: `#/projects/${route.id}` }, { label: 'Runs' }]
            : [{ label: 'Projects', href: '#/projects' }, { label: `Run ${route.id.slice(0, 8)}` }];

  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1.5 text-sm">
        {trail.map((item, index) => (
          <li key={`${item.label}-${index}`} className="flex min-w-0 items-center gap-1.5">
            {index > 0 && (
              <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground/70">
                <title>separator</title>
              </ChevronRight>
            )}
            {item.href ? (
              <a
                href={item.href}
                className="truncate text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/45"
              >
                {item.label}
              </a>
            ) : (
              <span className="truncate font-medium text-foreground" aria-current="page">
                {item.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

function AccountMenu({ user, onLogout }: { user: UserDto; onLogout: () => Promise<void> }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="gap-2 px-1.5" aria-label={`Account menu for ${user.email}`}>
          <Avatar>
            <AvatarFallback>
              <UserRound aria-hidden className="size-4" />
            </AvatarFallback>
          </Avatar>
          <span className="hidden max-w-[22ch] truncate text-sm font-medium lg:inline">{user.email}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="font-normal">
          <span className="block truncate text-sm font-medium">{user.email}</span>
          <span className="block text-xs text-muted-foreground">Signed in</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void onLogout()}>
          <LogOut aria-hidden />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The authenticated application shell: a grouped, collapsible inset sidebar on
 * desktop, a sheet on mobile, and a compact top bar with breadcrumb context,
 * the command trigger, theme and account controls. Every destination comes from
 * the router, so nothing is invented.
 */
export function AppShell({ user, route, onLogout, children }: { user: UserDto; route: Route; onLogout: () => Promise<void>; children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [projects, setProjects] = useState<ProjectDto[] | null>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const navigatingRef = useRef(false);
  const currentRouteKey = 'id' in route ? `${route.name}:${route.id}` : route.name;
  const previousRouteKey = useRef(currentRouteKey);

  // A route change dismisses the mobile sheet and moves focus to the content
  // region, so keyboard and screen-reader users start at the new page instead
  // of the link they just left. The first render is deliberately ignored.
  useEffect(() => {
    if (previousRouteKey.current === currentRouteKey) return;
    previousRouteKey.current = currentRouteKey;
    // The sheet restores focus to its trigger by default; on a navigation the
    // new page content is the sensible focus target instead.
    if (sheetOpen) navigatingRef.current = true;
    setSheetOpen(false);
    const frame = requestAnimationFrame(() => {
      // The command palette restores focus to its trigger after a jump; that
      // deliberate target wins over the generic page focus.
      if (document.activeElement === searchButtonRef.current || document.activeElement === mainRef.current) return;
      mainRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [currentRouteKey, sheetOpen]);

  // One project list feeds the breadcrumb, the sidebar and the palette. It is
  // refreshed on route changes (a project may have just been created) and
  // whenever the palette opens.
  useEffect(() => {
    let cancelled = false;
    api
      .projects()
      .then(({ projects: list }) => {
        if (!cancelled) setProjects(list);
      })
      .catch(() => {
        // Context is optional; the pages keep their own error handling.
        if (!cancelled) setProjects((current) => current ?? []);
      });
    return () => {
      cancelled = true;
    };
  }, [route, paletteOpen]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !paletteOpen) {
        event.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paletteOpen]);

  const projectId = route.name === 'project' || route.name === 'projectStories' || route.name === 'projectRuns' ? route.id : undefined;
  const projectName = projectId ? projects?.find((project) => project.id === projectId)?.name : undefined;

  return (
    <>
      <div className="flex min-h-dvh bg-background">
        <aside
          data-testid="app-sidebar"
          className={cn('sticky top-0 hidden h-dvh shrink-0 flex-col p-3 transition-[width] duration-200 lg:flex', collapsed ? 'w-[72px]' : 'w-[248px]')}
        >
          <div className="flex h-full min-h-0 flex-col rounded-2xl border border-sidebar-border bg-sidebar p-2 shadow-[0_1px_2px_rgb(0_0_0/0.03)]">
            <div className={cn('flex items-center justify-between gap-1', collapsed && 'flex-col')}>
              <Brand collapsed={collapsed} />
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                aria-expanded={!collapsed}
                onClick={() => setCollapsed((value) => !value)}
                className={cn('shrink-0 text-muted-foreground', collapsed && 'mx-auto')}
              >
                {collapsed ? <ChevronRight aria-hidden /> : <ChevronLeft aria-hidden />}
              </Button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto pt-1">
              <Navigation route={route} {...(projectName ? { projectName } : {})} collapsed={collapsed} />
            </div>

            <Separator className="my-2 bg-sidebar-border" />
            {!collapsed && (
              <div className="mb-2 flex items-start gap-2 rounded-lg border border-sidebar-border bg-background/60 p-2.5 text-xs text-muted-foreground">
                <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-brand" />
                <span>Every merge needs a human approval.</span>
              </div>
            )}

            <div className={cn('flex items-center gap-2 border-t border-sidebar-border pt-2', collapsed ? 'flex-col' : 'justify-between')}>
              {!collapsed && (
                <span className="min-w-0 truncate px-1 text-xs text-muted-foreground" title={user.email}>
                  {user.email}
                </span>
              )}
              <Button variant="ghost" size="icon-sm" aria-label="Sign out" onClick={() => void onLogout()}>
                <LogOut aria-hidden />
              </Button>
            </div>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 items-center justify-between gap-3 border-b border-border bg-background px-3 sm:px-5">
            <div className="flex min-w-0 items-center gap-1.5">
              <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
                <SheetTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label="Open navigation menu" className="text-muted-foreground lg:hidden">
                    <Menu aria-hidden />
                  </Button>
                </SheetTrigger>
                <SheetContent
                  side="left"
                  className="w-[288px] max-w-[85vw] p-0"
                  onCloseAutoFocus={(event) => {
                    if (!navigatingRef.current) return;
                    navigatingRef.current = false;
                    event.preventDefault();
                    mainRef.current?.focus();
                  }}
                >
                  <SheetHeader>
                    <SheetTitle>Orbit navigation</SheetTitle>
                    <SheetDescription>Workspace, current context and account.</SheetDescription>
                  </SheetHeader>
                  <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3">
                    <Navigation
                      route={route}
                      {...(projectName ? { projectName } : {})}
                      onNavigate={() => {
                        navigatingRef.current = true;
                        setSheetOpen(false);
                      }}
                    />
                  </div>
                  <div className="mt-auto grid grid-cols-1 gap-3 border-t border-border p-4">
                    <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/50 p-2.5 text-xs text-muted-foreground">
                      <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-brand" />
                      <span>Every merge needs a human approval.</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-xs text-muted-foreground">{user.email}</span>
                      <Button variant="ghost" size="icon-sm" aria-label="Sign out" onClick={() => void onLogout()}>
                        <LogOut aria-hidden />
                      </Button>
                    </div>
                  </div>
                </SheetContent>
              </Sheet>

              <Breadcrumbs route={route} {...(projectName ? { projectName } : {})} />
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <Button
                ref={searchButtonRef}
                variant="outline"
                size="sm"
                aria-label="Search ⌘K or jump to"
                aria-keyshortcuts="Control+K Meta+K"
                onClick={() => setPaletteOpen(true)}
                className="gap-2 text-muted-foreground"
              >
                <Search aria-hidden />
                <span className="hidden sm:inline">Search</span>
                <Kbd className="hidden sm:inline-flex">⌘K</Kbd>
              </Button>
              <ThemeMenu />
              <AccountMenu user={user} onLogout={onLogout} />
            </div>
          </header>

          <main ref={mainRef} id="main-content" tabIndex={-1} className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 outline-none sm:px-6 lg:px-8">
            {children}
          </main>
        </div>
      </div>

      <CommandPalette
        open={paletteOpen}
        route={route}
        projects={projects}
        onClose={() => setPaletteOpen(false)}
        onLogout={onLogout}
        onAfterClose={() => searchButtonRef.current?.focus()}
      />
    </>
  );
}
