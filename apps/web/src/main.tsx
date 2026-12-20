import { App as AntApp, ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import { App } from './App';
import './styles.css';
import { orbitTheme } from './theme';

const root = document.getElementById('root');
if (!root) throw new Error('The web root element is missing.');

const prefersReducedMotion = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

createRoot(root).render(
  <ConfigProvider theme={{ ...orbitTheme, token: { ...orbitTheme.token, motion: !prefersReducedMotion } }}>
    <AntApp>
      <App />
    </AntApp>
  </ConfigProvider>,
);
