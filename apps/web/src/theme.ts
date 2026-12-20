import type { ThemeConfig } from 'antd';

/**
 * Orbit's Ant Design theme.
 *
 * Priority follows the documented cascade: global tokens first, then
 * component tokens. Alias tokens are derived by Ant Design from these values,
 * so the UI never needs to reach into internal component classes.
 */
const fontFamily = "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

export const orbitTheme: ThemeConfig = {
  token: {
    colorPrimary: '#1f5fbf',
    colorInfo: '#115e8a',
    colorSuccess: '#0f5a32',
    colorWarning: '#ad6800',
    colorError: '#b42318',
    colorTextBase: '#1b2430',
    colorBgBase: '#ffffff',
    colorBgLayout: '#f5f7fa',
    colorLink: '#1f5fbf',
    fontFamily,
    fontSize: 16,
    borderRadius: 8,
    controlHeight: 36,
    wireframe: false,
  },
  components: {
    Layout: {
      headerBg: '#ffffff',
      headerColor: '#1b2430',
      headerHeight: 60,
      headerPadding: '0 20px',
      bodyBg: '#f5f7fa',
    },
    Card: {
      headerFontSize: 18,
      bodyPadding: 20,
      headerPadding: 20,
    },
    Button: {
      fontWeight: 600,
      paddingInline: 18,
    },
    Form: {
      labelColor: '#1b2430',
      labelFontSize: 15,
      verticalLabelPadding: '0 0 6px',
      itemMarginBottom: 20,
    },
    Descriptions: {
      labelColor: '#56616f',
      contentColor: '#1b2430',
      titleMarginBottom: 12,
    },
    Timeline: {
      itemPaddingBottom: 18,
    },
    Breadcrumb: {
      linkColor: '#1f5fbf',
      lastItemColor: '#56616f',
    },
    List: {
      itemPadding: '14px 0',
    },
    Tag: {
      defaultBg: '#eef1f5',
      defaultColor: '#33404f',
    },
  },
};
