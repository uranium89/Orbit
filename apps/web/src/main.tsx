import { createRoot } from 'react-dom/client';

import { App } from './App';
import { ThemeProvider } from './components/ThemeProvider.tsx';
import './index.css';
import { applyStoredThemeBeforeRender } from './theme-preference';

// Paint the stored theme before React mounts so a dark-mode reload never
// flashes a light page. This is a bundled module, so CSP script-src stays 'self'.
applyStoredThemeBeforeRender();

const root = document.getElementById('root');
if (!root) throw new Error('The web root element is missing.');

createRoot(root).render(
  <ThemeProvider>
    <App />
  </ThemeProvider>,
);
