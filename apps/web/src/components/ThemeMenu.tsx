import { DesktopOutlined, MoonOutlined, SunOutlined } from '@ant-design/icons';
import type { ButtonProps, MenuProps } from 'antd';
import { Button, Dropdown } from 'antd';
import type { ReactNode } from 'react';

import type { ThemePreference } from '../theme-preference';
import { useThemePreference } from '../theme-context';

const labels: Record<ThemePreference, string> = { light: 'Light theme', dark: 'Dark theme', system: 'System theme' };

const icons: Record<ThemePreference, ReactNode> = {
  light: <SunOutlined />,
  dark: <MoonOutlined />,
  system: <DesktopOutlined />,
};

/** Light/dark/system preference control. The choice is persisted locally. */
export function ThemeMenu({ buttonProps }: { buttonProps?: ButtonProps }) {
  const { preference, resolved, setPreference } = useThemePreference();

  const items: MenuProps['items'] = (Object.keys(labels) as ThemePreference[]).map((value) => ({
    key: value,
    icon: icons[value],
    label: labels[value],
  }));

  return (
    <Dropdown
      trigger={['click']}
      placement="bottomRight"
      menu={{
        items,
        selectable: true,
        selectedKeys: [preference],
        onClick: ({ key }) => setPreference(key as ThemePreference),
      }}
    >
      <Button type="text" aria-label={`Theme: ${preference}`} icon={resolved === 'dark' ? <MoonOutlined /> : <SunOutlined />} {...buttonProps} />
    </Dropdown>
  );
}
