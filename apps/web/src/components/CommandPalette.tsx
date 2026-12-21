import type { ProjectDto } from '@orbit/contracts';
import { Monitor, FolderOpen, LayoutGrid, LogOut, Moon, Plus, Sun } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { requestNewProject } from '../app-commands';
import { navigate } from '../router';
import { useThemePreference } from '../theme-context';
import { CommandDialog, CommandEmpty, CommandFooter, CommandGroup, CommandGroupLabel, CommandInput, CommandItem, CommandList } from './ui/command.tsx';

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: ReactNode;
  keywords: string[];
  run: () => void;
}

interface PaletteGroup {
  name: string;
  items: PaletteItem[];
}

const groupOrder = ['Navigate', 'Projects', 'Actions', 'Theme'];
const maxProjectResults = 8;

/**
 * Cmd/Ctrl+K command palette. It is a WAI-ARIA combobox/listbox: focus stays in
 * the input, arrows move `aria-activedescendant`, Enter runs the active option
 * and Escape closes. Every option is a real Orbit route or client action built
 * from API data - there is no fake global search index.
 */
export function CommandPalette({
  open,
  projects,
  onClose,
  onLogout,
  onAfterClose,
}: {
  open: boolean;
  projects: ProjectDto[] | null;
  onClose: () => void;
  onLogout: () => Promise<void>;
  onAfterClose?: () => void;
}) {
  const { setPreference } = useThemePreference();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  // Reset while closing, never after opening: an after-open reset would wipe
  // the first characters a fast keyboard user types.
  const close = useCallback(() => {
    setQuery('');
    setActiveIndex(0);
    onClose();
    requestAnimationFrame(() => onAfterClose?.());
  }, [onClose, onAfterClose]);

  const groups = useMemo<PaletteGroup[]>(() => {
    const items: PaletteItem[] = [
      {
        id: 'nav-projects',
        group: 'Navigate',
        label: 'Projects overview',
        hint: 'Home',
        icon: <LayoutGrid />,
        keywords: ['home', 'dashboard', 'workspace'],
        run: () => {
          close();
          navigate('/projects');
        },
      },
      ...(projects ?? []).map<PaletteItem>((project) => ({
        id: `project-${project.id}`,
        group: 'Projects',
        label: project.name,
        hint: `on ${project.defaultBranch}`,
        icon: <FolderOpen />,
        keywords: ['project', 'repository', project.defaultBranch],
        run: () => {
          close();
          navigate(`/projects/${project.id}`);
        },
      })),
      {
        id: 'action-new-project',
        group: 'Actions',
        label: 'New project',
        hint: 'Create',
        icon: <Plus />,
        keywords: ['create', 'add', 'repository'],
        run: () => {
          close();
          requestNewProject();
        },
      },
      {
        id: 'action-sign-out',
        group: 'Actions',
        label: 'Sign out',
        icon: <LogOut />,
        keywords: ['logout', 'account'],
        run: () => {
          close();
          void onLogout();
        },
      },
      {
        id: 'theme-light',
        group: 'Theme',
        label: 'Light theme',
        icon: <Sun />,
        keywords: ['appearance', 'color'],
        run: () => {
          setPreference('light');
          close();
        },
      },
      {
        id: 'theme-dark',
        group: 'Theme',
        label: 'Dark theme',
        icon: <Moon />,
        keywords: ['appearance', 'color', 'night'],
        run: () => {
          setPreference('dark');
          close();
        },
      },
      {
        id: 'theme-system',
        group: 'Theme',
        label: 'System theme',
        icon: <Monitor />,
        keywords: ['appearance', 'auto', 'os'],
        run: () => {
          setPreference('system');
          close();
        },
      },
    ];

    const normalized = query.trim().toLowerCase();
    const matches = (item: PaletteItem): boolean =>
      normalized.length === 0 || [item.label, item.group, item.hint ?? '', ...item.keywords].join(' ').toLowerCase().includes(normalized);

    const filtered = items.filter(matches);
    const projectMatches = filtered.filter((item) => item.group === 'Projects').slice(0, maxProjectResults);
    const kept = new Set(projectMatches.map((item) => item.id));
    const limited = filtered.filter((item) => item.group !== 'Projects' || kept.has(item.id));

    return groupOrder.map((name) => ({ name, items: limited.filter((item) => item.group === name) })).filter((group) => group.items.length > 0);
  }, [projects, query, close, onLogout, setPreference]);

  const flat = useMemo(() => groups.flatMap((group) => group.items), [groups]);
  const active = flat[Math.min(activeIndex, Math.max(flat.length - 1, 0))];

  // Focus before paint so the first typed character is not lost.
  useLayoutEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!active) return;
    document.getElementById(`palette-option-${active.id}`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  function move(delta: number): void {
    if (flat.length === 0) return;
    setActiveIndex((index) => (index + delta + flat.length) % flat.length);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      move(1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      move(-1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      active?.run();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  }

  return (
    <CommandDialog open={open} onOpenChange={(next) => (!next ? close() : undefined)} label="Command palette">
      <CommandInput
        ref={inputRef}
        role="combobox"
        aria-label="Search projects and actions"
        aria-expanded
        aria-controls="command-palette-list"
        aria-autocomplete="list"
        {...(active ? { 'aria-activedescendant': `palette-option-${active.id}` } : {})}
        placeholder="Search projects and actions…"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActiveIndex(0);
        }}
        onKeyDown={onKeyDown}
      />

      <CommandList id="command-palette-list" role="listbox" aria-label="Commands and projects">
        {groups.map((group) => {
          const groupId = `palette-group-${group.name.toLowerCase()}`;
          return (
            <CommandGroup key={group.name} aria-labelledby={groupId}>
              <CommandGroupLabel id={groupId}>{group.name}</CommandGroupLabel>
              {group.items.map((item) => {
                const index = flat.indexOf(item);
                return (
                  <CommandItem
                    key={item.id}
                    id={`palette-option-${item.id}`}
                    role="option"
                    aria-selected={index === activeIndex}
                    selected={index === activeIndex}
                    onClick={item.run}
                    onMouseMove={() => setActiveIndex(index)}
                  >
                    <span aria-hidden className="text-muted-foreground [&_svg]:size-4">
                      {item.icon}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {item.hint && (
                      <span aria-hidden className="ml-auto shrink-0 text-xs text-muted-foreground">
                        {item.hint}
                      </span>
                    )}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          );
        })}
        {flat.length === 0 && <CommandEmpty role="status">No matching commands or projects.</CommandEmpty>}
      </CommandList>

      <CommandFooter>
        <span>{projects === null ? 'Loading projects…' : `${projects.length} projects available`}</span>
        <span className="hidden sm:inline">↑↓ navigate · ↵ select · esc close</span>
      </CommandFooter>
    </CommandDialog>
  );
}
