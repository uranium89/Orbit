import { useEffect, useState } from 'react';

export type Route =
  | { name: 'projects' }
  | { name: 'project'; id: string }
  | { name: 'projectStories'; id: string }
  | { name: 'projectRuns'; id: string }
  | { name: 'run'; id: string };

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const [head, id, section] = parts;
  if (head === 'projects' && id) {
    if (section === 'stories') return { name: 'projectStories', id };
    if (section === 'runs') return { name: 'projectRuns', id };
    return { name: 'project', id };
  }
  if (head === 'runs' && id) return { name: 'run', id };
  return { name: 'projects' };
}

export function navigate(path: string): void {
  window.location.hash = path.startsWith('/') ? path : `/${path}`;
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash));
  useEffect(() => {
    const onHashChange = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  return route;
}
