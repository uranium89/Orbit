import type { ProjectDto, UserDto } from '@orbit/contracts';
import {
  AppstoreOutlined,
  DownOutlined,
  FolderOpenOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuOutlined,
  MenuUnfoldOutlined,
  MonitorOutlined,
  SearchOutlined,
  UserOutlined,
} from '@ant-design/icons';
import type { BreadcrumbProps, MenuProps } from 'antd';
import { Alert, Avatar, Breadcrumb, Button, Drawer, Dropdown, Flex, Grid, Layout, Menu, Segmented, Typography, theme as antdTheme } from 'antd';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { api } from '../api';
import type { Route } from '../router';
import type { ThemePreference } from '../theme-preference';
import { CommandPalette } from './CommandPalette';
import { ThemeMenu } from './ThemeMenu';
import { useThemePreference } from '../theme-context';

function navigationItems(route: Route, projectName: string | undefined): NonNullable<MenuProps['items']> {
  const workspace: NonNullable<MenuProps['items']> = [{ key: 'projects', icon: <AppstoreOutlined />, label: <a href="#/projects">Projects</a> }];
  const current: NonNullable<MenuProps['items']> = [];
  if (route.name === 'project') {
    current.push({ key: 'project', icon: <FolderOpenOutlined />, label: <a href={`#/projects/${route.id}`}>{projectName ?? 'Project workspace'}</a> });
  }
  if (route.name === 'run') {
    current.push({ key: 'run', icon: <MonitorOutlined />, label: <a href={`#/runs/${route.id}`}>Run monitoring</a> });
  }

  const items: NonNullable<MenuProps['items']> = [{ type: 'group', key: 'workspace', label: 'Workspace', children: workspace }];
  if (current.length > 0) items.push({ type: 'group', key: 'current', label: 'Current', children: current });
  return items;
}

function selectedKeys(route: Route): string[] {
  if (route.name === 'project') return ['project'];
  if (route.name === 'run') return ['run'];
  return ['projects'];
}

function Navigation({ route, projectName, onNavigate }: { route: Route; projectName?: string; onNavigate?: () => void }) {
  const { resolved } = useThemePreference();
  return (
    <Menu
      mode="inline"
      theme={resolved === 'dark' ? 'dark' : 'light'}
      items={navigationItems(route, projectName)}
      selectedKeys={selectedKeys(route)}
      {...(onNavigate ? { onClick: onNavigate } : {})}
      style={{ borderInlineEnd: 0 }}
    />
  );
}

function Brand({ collapsed }: { collapsed: boolean }) {
  const { token } = antdTheme.useToken();
  return (
    <div
      style={{
        padding: collapsed ? `${token.padding}px 0` : `${token.padding}px ${token.paddingSM}px ${token.paddingSM}px`,
        textAlign: collapsed ? 'center' : 'start',
      }}
    >
      <a href="#/projects" style={{ display: 'inline-flex', alignItems: 'center', gap: token.marginXS }}>
        <Avatar shape="square" size={30} style={{ background: token.colorPrimary, color: token.colorWhite, fontWeight: token.fontWeightStrong }}>
          O
        </Avatar>
        {!collapsed && (
          <span>
            <Typography.Text strong style={{ display: 'block', color: token.colorText }}>
              Orbit
            </Typography.Text>
            <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
              Software factory
            </Typography.Text>
          </span>
        )}
      </a>
    </div>
  );
}

function ThemeSegmented({ block = false }: { block?: boolean }) {
  const { preference, setPreference } = useThemePreference();
  return (
    <Segmented
      block={block}
      size="small"
      aria-label="Theme"
      value={preference}
      onChange={(value) => setPreference(value as ThemePreference)}
      options={[
        { value: 'light', label: 'Light' },
        { value: 'dark', label: 'Dark' },
        { value: 'system', label: 'System' },
      ]}
    />
  );
}

/**
 * The authenticated application shell: grouped, collapsible desktop navigation,
 * a compact top bar with search/theme/account controls, and an accessible mobile
 * drawer. Every destination comes from the router, so nothing is invented.
 */
export function AppShell({ user, route, onLogout, children }: { user: UserDto; route: Route; onLogout: () => Promise<void>; children: ReactNode }) {
  const { token } = antdTheme.useToken();
  const { preference, resolved } = useThemePreference();
  const screens = Grid.useBreakpoint();
  const desktop = screens.lg === true;
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [projects, setProjects] = useState<ProjectDto[] | null>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);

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
    // A route change means the drawer's destination was reached (or the person
    // navigated with browser controls), so the drawer must not stay over it.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMobileNavOpen(false);
  }, [route]);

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

  const projectName = route.name === 'project' ? projects?.find((project) => project.id === route.id)?.name : undefined;

  const breadcrumbItems: BreadcrumbProps['items'] =
    route.name === 'projects'
      ? [{ title: 'Projects' }]
      : route.name === 'project'
        ? [{ title: <a href="#/projects">Projects</a> }, { title: projectName ?? 'Project' }]
        : [{ title: <a href="#/projects">Projects</a> }, { title: `Run ${route.id.slice(0, 8)}` }];

  const accountMenu: MenuProps = {
    items: [
      {
        key: 'identity',
        disabled: true,
        label: (
          <div style={{ paddingBlock: token.paddingXXS }}>
            <Typography.Text strong style={{ display: 'block' }}>
              {user.email}
            </Typography.Text>
            <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
              Signed in
            </Typography.Text>
          </div>
        ),
      },
      { type: 'divider' },
      { key: 'logout', icon: <LogoutOutlined />, label: 'Sign out' },
    ],
    onClick: ({ key }) => {
      if (key === 'logout') void onLogout();
    },
  };

  return (
    <>
      <Layout style={{ minHeight: '100dvh' }}>
        {desktop && (
          <Layout.Sider
            width={248}
            collapsedWidth={72}
            collapsed={collapsed}
            collapsible
            trigger={null}
            theme={resolved === 'dark' ? 'dark' : 'light'}
            style={{
              borderInlineEnd: `1px solid ${token.colorBorderSecondary}`,
              background: token.colorBgContainer,
              position: 'sticky',
              top: 0,
              height: '100dvh',
              overflow: 'auto',
            }}
          >
            <Flex vertical style={{ minHeight: '100%' }}>
              <Brand collapsed={collapsed} />
              <nav aria-label="Primary">
                <Navigation route={route} {...(projectName ? { projectName } : {})} />
              </nav>
              <div style={{ marginTop: 'auto', padding: collapsed ? token.paddingXS : token.padding }}>
                {!collapsed && <Alert type="info" showIcon title="Every merge needs a human approval." style={{ marginBottom: token.marginSM }} />}
                <Flex align="center" justify={collapsed ? 'center' : 'space-between'} gap="small" wrap>
                  {!collapsed && (
                    <Typography.Text type="secondary" ellipsis style={{ maxWidth: 130, fontSize: token.fontSizeSM }}>
                      {user.email}
                    </Typography.Text>
                  )}
                  <Button type="text" icon={<LogoutOutlined />} aria-label="Sign out" onClick={() => void onLogout()} />
                </Flex>
              </div>
            </Flex>
          </Layout.Sider>
        )}

        <Layout style={{ minWidth: 0 }}>
          <Layout.Header
            style={{
              background: token.colorBgContainer,
              borderBottom: `1px solid ${token.colorBorderSecondary}`,
              paddingInline: desktop ? token.paddingLG : token.paddingSM,
              display: 'flex',
              alignItems: 'center',
              height: 56,
              lineHeight: 'normal',
              position: 'sticky',
              top: 0,
              zIndex: token.zIndexPopupBase - 1,
            }}
          >
            <Flex align="center" justify="space-between" gap="small" style={{ width: '100%', minWidth: 0 }}>
              <Flex align="center" gap="small" style={{ minWidth: 0 }}>
                <Button
                  type="text"
                  icon={desktop ? collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined /> : <MenuOutlined />}
                  aria-label={desktop ? (collapsed ? 'Expand sidebar' : 'Collapse sidebar') : 'Open navigation menu'}
                  aria-expanded={desktop ? !collapsed : mobileNavOpen}
                  onClick={() => (desktop ? setCollapsed((value) => !value) : setMobileNavOpen(true))}
                />
                {!desktop && (
                  <Typography.Text strong style={{ color: token.colorPrimary, whiteSpace: 'nowrap' }}>
                    Orbit
                  </Typography.Text>
                )}
                <Breadcrumb items={breadcrumbItems} className="header-breadcrumb" />
              </Flex>
              <Flex align="center" gap={token.paddingXXS} style={{ flexShrink: 0 }}>
                <Button
                  ref={searchButtonRef}
                  type="text"
                  icon={<SearchOutlined />}
                  aria-label="Search ⌘K or jump to"
                  aria-keyshortcuts="Control+K Meta+K"
                  onClick={() => setPaletteOpen(true)}
                >
                  {desktop && (
                    <>
                      <span className="search-label">Search</span>{' '}
                      <Typography.Text aria-hidden keyboard style={{ marginInlineStart: token.marginXS, fontSize: token.fontSizeSM }}>
                        ⌘K
                      </Typography.Text>
                    </>
                  )}
                </Button>
                <span aria-label={`Theme preference: ${preference}`}>
                  <ThemeMenu />
                </span>
                <Dropdown menu={accountMenu} trigger={['click']} placement="bottomRight">
                  <Button type="text" aria-label={`Account menu for ${user.email}`}>
                    <Avatar size="small" icon={<UserOutlined />} />
                    {desktop && <span className="account-label">{user.email}</span>}
                    <DownOutlined style={{ fontSize: token.fontSizeSM }} />
                  </Button>
                </Dropdown>
              </Flex>
            </Flex>
          </Layout.Header>
          <Layout.Content id="main-content" tabIndex={-1} style={{ padding: desktop ? token.paddingLG : token.padding, width: '100%', minWidth: 0 }}>
            <div style={{ width: '100%', maxWidth: 1280, margin: '0 auto', minWidth: 0 }}>{children}</div>
          </Layout.Content>
        </Layout>
      </Layout>

      <Drawer title="Orbit navigation" placement="left" size={288} open={!desktop && mobileNavOpen} onClose={() => setMobileNavOpen(false)}>
        <Flex vertical style={{ minHeight: '100%' }}>
          <nav aria-label="Primary">
            <Navigation route={route} {...(projectName ? { projectName } : {})} onNavigate={() => setMobileNavOpen(false)} />
          </nav>
          <div style={{ marginTop: 'auto', paddingTop: token.padding }}>
            <Alert type="info" showIcon title="Every merge needs a human approval." style={{ marginBottom: token.margin }} />
            <ThemeSegmented block />
            <Typography.Text type="secondary" style={{ display: 'block', marginTop: token.margin, fontSize: token.fontSizeSM }}>
              Signed in as {user.email}
            </Typography.Text>
            <Button block icon={<LogoutOutlined />} onClick={() => void onLogout()} style={{ marginTop: token.marginXS }}>
              Sign out
            </Button>
          </div>
        </Flex>
      </Drawer>

      <CommandPalette
        open={paletteOpen}
        projects={projects}
        onClose={() => setPaletteOpen(false)}
        onLogout={onLogout}
        onAfterClose={() => searchButtonRef.current?.focus()}
      />
    </>
  );
}
