import { theme, type ThemeConfig } from 'antd';

/**
 * Orbit's Ant Design themes.
 *
 * Priority follows the documented cascade: global tokens first, then
 * component tokens. Alias tokens are derived by Ant Design from these values,
 * so the UI never needs to reach into internal component classes. The dark
 * theme is the documented `darkAlgorithm`, not a second hand-written palette.
 */
const fontFamily = "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

const sharedToken: NonNullable<ThemeConfig['token']> = {
  colorPrimary: '#1f5fbf',
  colorInfo: '#115e8a',
  colorSuccess: '#0f5a32',
  colorWarning: '#8a5200',
  colorError: '#b42318',
  fontFamily,
  fontSize: 16,
  borderRadius: 8,
  controlHeight: 36,
  wireframe: false,
};

/**
 * Status tags use the *Bg token as their fill and the base color as text, so the
 * fills stay light enough for WCAG AA. Dark mode derives its own fills from the
 * dark algorithm and keeps the same base hues.
 */
export const lightTheme: ThemeConfig = {
  algorithm: theme.defaultAlgorithm,
  token: {
    ...sharedToken,
    colorInfoBg: '#e6f4fb',
    colorInfoBorder: '#a9d3e8',
    colorSuccessBg: '#e8f5ee',
    colorSuccessBorder: '#a7d8bd',
    colorWarningBg: '#fffbe6',
    colorWarningBorder: '#f0d58a',
    colorErrorBg: '#fef2f2',
    colorErrorBorder: '#f3b8b3',
    colorTextBase: '#1b2430',
    // Secondary/tertiary text must keep WCAG AA contrast on white; Ant
    // Design's derived alpha values are too light (2.75:1) once the CSS-in-JS
    // runtime actually applies them.
    colorTextSecondary: '#56616f',
    colorTextDescription: '#56616f',
    colorTextTertiary: '#5a6572',
    colorBgBase: '#ffffff',
    colorBgLayout: '#f5f7fa',
    colorLink: '#1f5fbf',
  },
  components: {
    Layout: {
      headerBg: '#ffffff',
      headerColor: '#1b2430',
      headerHeight: 56,
      headerPadding: '0 20px',
      bodyBg: '#f5f7fa',
      siderBg: '#ffffff',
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
    Menu: {
      groupTitleColor: '#56616f',
    },
    Segmented: {
      itemColor: '#56616f',
      itemSelectedColor: '#1b2430',
    },
  },
};

export const darkTheme: ThemeConfig = {
  algorithm: theme.darkAlgorithm,
  token: {
    ...sharedToken,
    // The brand blue is darkened for light surfaces; on a near-black canvas it
    // needs to be lighter to stay readable.
    colorPrimary: '#6ea8ff',
    colorLink: '#9cc4ff',
    colorTextBase: '#e8eef7',
    // The dark algorithm's default alpha text drops below WCAG AA on the
    // near-black canvas, so secondary/tertiary text is set explicitly.
    colorTextSecondary: '#b3bdca',
    colorTextTertiary: '#9aa5b3',
    colorTextDescription: '#b3bdca',
    colorTextQuaternary: '#8b96a4',
    // Primary surfaces are light in dark mode, so their label must be dark.
    colorTextLightSolid: '#0b1220',
    // Status tags need a dark fill and a bright label to stay AA in dark mode.
    colorInfo: '#8ed0ff',
    colorInfoBg: '#0b2230',
    colorInfoBorder: '#1c4a63',
    colorSuccess: '#7ee2a5',
    colorSuccessBg: '#0f2a1a',
    colorSuccessBorder: '#1f5a37',
    colorWarning: '#ffd27a',
    colorWarningBg: '#2b1f05',
    colorWarningBorder: '#6b4d12',
    colorError: '#ff9a92',
    colorErrorBg: '#2b0f0d',
    colorErrorBorder: '#6b2620',
    colorBgBase: '#0d1117',
    colorBgLayout: '#090c11',
    colorBgContainer: '#121821',
  },
  components: {
    Layout: {
      headerBg: '#0d1117',
      headerColor: '#e8eef7',
      headerHeight: 56,
      headerPadding: '0 20px',
      bodyBg: '#090c11',
      siderBg: '#0d1117',
    },
    Card: {
      headerFontSize: 18,
      bodyPadding: 20,
      headerPadding: 20,
    },
    Form: {
      labelFontSize: 15,
      verticalLabelPadding: '0 0 6px',
      itemMarginBottom: 20,
    },
    Descriptions: {
      titleMarginBottom: 12,
    },
    Timeline: {
      itemPaddingBottom: 18,
    },
    List: {
      itemPadding: '14px 0',
    },
    Tag: {
      defaultBg: '#1c2531',
      defaultColor: '#c9d4e2',
    },
    Menu: {
      itemBg: 'transparent',
      subMenuItemBg: 'transparent',
      darkItemBg: 'transparent',
      darkSubMenuItemBg: 'transparent',
      darkItemColor: '#dbe4f0',
      darkItemHoverColor: '#ffffff',
      darkItemSelectedColor: '#cfe3ff',
      darkItemSelectedBg: 'rgba(110, 168, 255, 0.2)',
      darkGroupTitleColor: '#b3bdca',
      groupTitleColor: '#b3bdca',
    },
    Segmented: {
      itemColor: '#b3bdca',
      itemSelectedColor: '#e8eef7',
    },
    Breadcrumb: {
      linkColor: '#9cc4ff',
      linkHoverColor: '#cfe3ff',
      lastItemColor: '#b3bdca',
      separatorColor: '#9aa5b3',
    },
    Button: {
      fontWeight: 600,
      paddingInline: 18,
      primaryColor: '#0b1220',
    },
  },
};
