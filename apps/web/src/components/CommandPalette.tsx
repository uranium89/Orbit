import type { ProjectDto } from '@orbit/contracts';
import {
  AppstoreOutlined,
  DesktopOutlined,
  FolderOpenOutlined,
  LogoutOutlined,
  MoonOutlined,
  PlusOutlined,
  SearchOutlined,
  SunOutlined,
} from '@ant-design/icons';
import { Flex, Input, Modal, Typography, theme as antdTheme, type InputRef } from 'antd';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { requestNewProject } from '../app-commands';
import { navigate } from '../router';
import { useThemePreference } from '../theme-context';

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
  const { token } = antdTheme.useToken();
  const { setPreference } = useThemePreference();
  const inputRef = useRef<InputRef>(null);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  // Reset while closing, never after opening: an after-open reset would wipe
  // the first characters a fast keyboard user types.
  const close = useCallback(() => {
    setQuery('');
    setActiveIndex(0);
    onClose();
  }, [onClose]);

  const groups = useMemo<PaletteGroup[]>(() => {
    const items: PaletteItem[] = [
      {
        id: 'nav-projects',
        group: 'Navigate',
        label: 'Projects overview',
        hint: 'Home',
        icon: <AppstoreOutlined />,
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
        icon: <FolderOpenOutlined />,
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
        icon: <PlusOutlined />,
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
        icon: <LogoutOutlined />,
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
        icon: <SunOutlined />,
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
        icon: <MoonOutlined />,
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
        icon: <DesktopOutlined />,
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

  // Focus before the open animation so the first typed character is not lost.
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
    <Modal
      open={open}
      onCancel={close}
      footer={null}
      closable={false}
      width={560}
      style={{ top: 84 }}
      title={<span className="sr-only">Command palette</span>}
      styles={{ header: { display: 'none' }, body: { padding: 0 } }}
      afterOpenChange={(visible) => {
        if (!visible) {
          onAfterClose?.();
          return;
        }
        requestAnimationFrame(() => inputRef.current?.focus());
      }}
    >
      <div style={{ padding: token.paddingSM, borderBottom: `1px solid ${token.colorBorderSecondary}` }}>
        <Input
          ref={inputRef}
          role="combobox"
          aria-label="Search projects and actions"
          aria-expanded
          aria-controls="command-palette-list"
          aria-autocomplete="list"
          {...(active ? { 'aria-activedescendant': `palette-option-${active.id}` } : {})}
          autoComplete="off"
          prefix={<SearchOutlined />}
          placeholder="Search projects and actions…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={onKeyDown}
        />
      </div>

      <div id="command-palette-list" role="listbox" aria-label="Commands and projects" style={{ maxHeight: 360, overflowY: 'auto', padding: token.paddingXS }}>
        {groups.map((group) => (
          <div key={group.name} role="group" aria-labelledby={`palette-group-${group.name.toLowerCase()}`}>
            <div
              id={`palette-group-${group.name.toLowerCase()}`}
              style={{
                padding: `${token.paddingXS}px ${token.paddingSM}px`,
                color: token.colorTextTertiary,
                fontSize: token.fontSizeSM,
                fontWeight: token.fontWeightStrong,
              }}
            >
              {group.name}
            </div>
            {group.items.map((item) => {
              const index = flat.indexOf(item);
              const selected = index === activeIndex;
              return (
                <div
                  key={item.id}
                  id={`palette-option-${item.id}`}
                  role="option"
                  aria-selected={selected}
                  onClick={item.run}
                  onMouseMove={() => setActiveIndex(index)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: token.marginSM,
                    minHeight: 40,
                    padding: `${token.paddingXS}px ${token.paddingSM}px`,
                    borderRadius: token.borderRadiusSM,
                    cursor: 'pointer',
                    background: selected ? token.colorFillSecondary : 'transparent',
                    color: token.colorText,
                  }}
                >
                  <span aria-hidden style={{ color: token.colorTextSecondary }}>
                    {item.icon}
                  </span>
                  <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.label}</span>
                  {item.hint && (
                    <span aria-hidden style={{ marginInlineStart: 'auto', color: token.colorTextTertiary, fontSize: token.fontSizeSM }}>
                      {item.hint}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        ))}
        {flat.length === 0 && (
          <div role="status" style={{ padding: token.padding, color: token.colorTextSecondary, textAlign: 'center' }}>
            No matching commands or projects.
          </div>
        )}
      </div>

      <Flex
        justify="space-between"
        align="center"
        gap="small"
        wrap
        style={{ padding: `${token.paddingXS}px ${token.paddingSM}px`, borderTop: `1px solid ${token.colorBorderSecondary}`, color: token.colorTextTertiary }}
      >
        <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
          {projects === null ? 'Loading projects…' : `${projects.length} projects available`}
        </Typography.Text>
        <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
          ↑↓ navigate · ↵ select · esc close
        </Typography.Text>
      </Flex>
    </Modal>
  );
}
