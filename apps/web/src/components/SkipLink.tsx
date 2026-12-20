import { theme as antdTheme } from 'antd';
import { useState } from 'react';

/**
 * The skip link is the first tab stop. It is styled from Ant Design theme
 * tokens so it stays part of the same design system as the rest of the shell.
 */
export function SkipLink() {
  const { token } = antdTheme.useToken();
  const [focused, setFocused] = useState(false);
  return (
    <a
      href="#main-content"
      onClick={(event) => {
        // The app is hash-routed: letting the default anchor jump change the
        // hash would navigate away from the current run. Move focus instead.
        event.preventDefault();
        document.getElementById('main-content')?.focus();
      }}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={{
        position: 'absolute',
        left: token.marginSM,
        top: focused ? token.marginSM : -80,
        zIndex: token.zIndexPopupBase,
        padding: `${token.paddingXS}px ${token.paddingSM}px`,
        borderRadius: token.borderRadius,
        background: token.colorPrimary,
        color: token.colorWhite,
        fontWeight: token.fontWeightStrong,
      }}
    >
      Skip to main content
    </a>
  );
}
