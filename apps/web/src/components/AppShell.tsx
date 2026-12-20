import type { UserDto } from '@orbit/contracts';
import { AppstoreOutlined, DownOutlined, FolderOpenOutlined, LogoutOutlined, MenuOutlined, MonitorOutlined, UserOutlined } from '@ant-design/icons';
import type { BreadcrumbProps, MenuProps } from 'antd';
import { Alert, Avatar, Breadcrumb, Button, Drawer, Dropdown, Flex, Grid, Layout, Menu, Typography, theme as antdTheme } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';

import { api } from '../api';
import type { Route } from '../router';

function navigationItems(route: Route): NonNullable<MenuProps['items']> {
  const items: NonNullable<MenuProps['items']> = [{ key: 'projects', icon: <AppstoreOutlined />, label: <a href="#/projects">Projects</a> }];
  if (route.name === 'project') {
    items.push({ key: 'project', icon: <FolderOpenOutlined />, label: <a href={`#/projects/${route.id}`}>Project workspace</a> });
  }
  if (route.name === 'run') {
    items.push({ key: 'run', icon: <MonitorOutlined />, label: <a href={`#/runs/${route.id}`}>Run monitoring</a> });
  }
  return items;
}

function selectedKeys(route: Route): string[] {
  if (route.name === 'project') return ['project'];
  if (route.name === 'run') return ['run'];
  return ['projects'];
}

function Navigation({ route, onNavigate }: { route: Route; onNavigate?: () => void }) {
  return (
    <Menu
      mode="inline"
      items={navigationItems(route)}
      selectedKeys={selectedKeys(route)}
      {...(onNavigate ? { onClick: onNavigate } : {})}
      style={{ borderInlineEnd: 0 }}
    />
  );
}

/**
 * The authenticated application shell: a desktop sidebar, a mobile navigation
 * drawer, breadcrumb context and the account menu. It only links to routes the
 * router already supports, so it never invents destinations.
 */
export function AppShell({ user, route, onLogout, children }: { user: UserDto; route: Route; onLogout: () => Promise<void>; children: ReactNode }) {
  const { token } = antdTheme.useToken();
  const screens = Grid.useBreakpoint();
  const desktop = screens.lg === true;
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [projectNames, setProjectNames] = useState<Record<string, string>>({});

  // Resolve the project name for breadcrumb context without changing the
  // project page's own data flow. Failures leave the generic label in place.
  useEffect(() => {
    if (route.name !== 'project') return;
    const projectId = route.id;
    let cancelled = false;
    api
      .projects()
      .then(({ projects }) => {
        if (cancelled) return;
        const match = projects.find((project) => project.id === projectId);
        if (match) setProjectNames((current) => (current[projectId] ? current : { ...current, [projectId]: match.name }));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [route]);

  useEffect(() => {
    // A route change means the drawer's destination was reached (or the person
    // navigated with browser controls), so the drawer must not stay over it.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMobileNavOpen(false);
  }, [route]);

  const breadcrumbItems: BreadcrumbProps['items'] =
    route.name === 'projects'
      ? [{ title: 'Projects' }]
      : route.name === 'project'
        ? [{ title: <a href="#/projects">Projects</a> }, { title: projectNames[route.id] ?? 'Project' }]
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
          <Layout.Sider width={248} theme="light" style={{ borderInlineEnd: `1px solid ${token.colorBorderSecondary}`, background: token.colorBgContainer }}>
            <Flex vertical style={{ minHeight: '100%' }}>
              <div style={{ padding: `${token.paddingLG}px ${token.padding}px ${token.paddingSM}px` }}>
                <a href="#/projects" aria-label="Orbit home" style={{ display: 'block' }}>
                  <Typography.Title level={4} style={{ margin: 0, color: token.colorPrimary }}>
                    Orbit
                  </Typography.Title>
                </a>
                <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
                  Software factory
                </Typography.Text>
              </div>
              <nav aria-label="Primary">
                <Navigation route={route} />
              </nav>
              <div style={{ marginTop: 'auto', padding: token.padding }}>
                <Alert type="info" showIcon title="Every merge needs a human approval." />
              </div>
            </Flex>
          </Layout.Sider>
        )}

        <Layout style={{ minWidth: 0 }}>
          <Layout.Header
            style={{
              background: token.colorBgContainer,
              borderBottom: `1px solid ${token.colorBorderSecondary}`,
              paddingInline: desktop ? token.paddingLG : token.padding,
              display: 'flex',
              alignItems: 'center',
            }}
          >
            <Flex align="center" justify="space-between" gap="small" style={{ width: '100%', minWidth: 0 }}>
              <Flex align="center" gap="small" style={{ minWidth: 0 }}>
                {!desktop && (
                  <>
                    <Button
                      type="text"
                      icon={<MenuOutlined />}
                      aria-label="Open navigation menu"
                      aria-expanded={mobileNavOpen}
                      onClick={() => setMobileNavOpen(true)}
                    />
                    <Typography.Text strong style={{ color: token.colorPrimary }}>
                      Orbit
                    </Typography.Text>
                  </>
                )}
                <Breadcrumb items={breadcrumbItems} className="header-breadcrumb" />
              </Flex>
              <Dropdown menu={accountMenu} trigger={['click']} placement="bottomRight">
                <Button type="text" aria-label={`Account menu for ${user.email}`}>
                  <Avatar size="small" icon={<UserOutlined />} />
                  {desktop && <span className="account-label">{user.email}</span>}
                  <DownOutlined style={{ fontSize: token.fontSizeSM }} />
                </Button>
              </Dropdown>
            </Flex>
          </Layout.Header>
          <Layout.Content id="main-content" tabIndex={-1} style={{ padding: desktop ? token.paddingLG : token.padding, width: '100%', minWidth: 0 }}>
            <div style={{ width: '100%', maxWidth: 1280, margin: '0 auto', minWidth: 0 }}>{children}</div>
          </Layout.Content>
        </Layout>
      </Layout>

      <Drawer title="Orbit navigation" placement="left" size={288} open={!desktop && mobileNavOpen} onClose={() => setMobileNavOpen(false)}>
        <Navigation route={route} onNavigate={() => setMobileNavOpen(false)} />
        <Alert type="info" showIcon title="Every merge needs a human approval." style={{ marginTop: token.margin }} />
        <Button block style={{ marginTop: token.margin }} icon={<LogoutOutlined />} onClick={() => void onLogout()}>
          Sign out
        </Button>
      </Drawer>
    </>
  );
}
