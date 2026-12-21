/**
 * The skip link is the first tab stop. It stays visually hidden until focused,
 * then moves focus to the main content region without changing the hash route.
 */
export function SkipLink() {
  return (
    <a
      href="#main-content"
      onClick={(event) => {
        event.preventDefault();
        document.getElementById('main-content')?.focus();
      }}
      className="sr-only z-50 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:absolute focus:top-3 focus:left-3"
    >
      Skip to main content
    </a>
  );
}
