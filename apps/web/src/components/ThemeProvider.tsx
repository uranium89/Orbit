import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import { applyTheme, readThemePreference, resolveTheme, saveThemePreference, systemTheme, type ResolvedTheme, type ThemePreference } from '../theme-preference';
import { ThemeContext } from '../theme-context';

/** Owns the light/dark/system preference and keeps the document in sync. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(readThemePreference);
  const [system, setSystem] = useState<ResolvedTheme>(systemTheme);
  const resolved = resolveTheme(preference, system);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setSystem(media.matches ? 'dark' : 'light');
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    applyTheme(resolved, preference);
  }, [resolved, preference]);

  const setPreference = useCallback((next: ThemePreference) => {
    saveThemePreference(next);
    setPreferenceState(next);
  }, []);

  const value = useMemo(() => ({ preference, resolved, setPreference }), [preference, resolved, setPreference]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
