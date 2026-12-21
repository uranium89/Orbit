/**
 * Theme preference is a non-secret UI setting kept in localStorage. It is
 * validated on every read so a corrupted value falls back to `system`, and it
 * is never sent to the API.
 */
export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'orbit.theme';
const preferences: readonly ThemePreference[] = ['light', 'dark', 'system'];

export function isThemePreference(value: unknown): value is ThemePreference {
  return typeof value === 'string' && (preferences as readonly string[]).includes(value);
}

export function readThemePreference(): ThemePreference {
  try {
    const stored = globalThis.localStorage?.getItem(THEME_STORAGE_KEY) ?? null;
    return isThemePreference(stored) ? stored : 'system';
  } catch {
    // Storage can be disabled; the UI still works, it just cannot persist.
    return 'system';
  }
}

export function saveThemePreference(preference: ThemePreference): void {
  try {
    globalThis.localStorage?.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Ignore an unavailable storage backend.
  }
}

export function systemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function resolveTheme(preference: ThemePreference, system: ResolvedTheme = systemTheme()): ResolvedTheme {
  return preference === 'system' ? system : preference;
}

/**
 * Mirrors the resolved theme onto the document as the `.dark` class and data
 * attributes. All painting is done by the compiled Tailwind stylesheet, so no
 * inline style is written here and the browser chrome follows `color-scheme`.
 */
export function applyTheme(resolved: ResolvedTheme, preference: ThemePreference = resolved): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.toggle('dark', resolved === 'dark');
  root.dataset.theme = resolved;
  root.dataset.themePreference = preference;
}

/**
 * Runs from the bundled entry module before React mounts, so a dark-mode reload
 * never flashes a light page. It is ordinary `script-src 'self'` code - there is
 * no inline script tag and no CSP relaxation.
 */
export function applyStoredThemeBeforeRender(): void {
  const preference = readThemePreference();
  applyTheme(resolveTheme(preference), preference);
}
