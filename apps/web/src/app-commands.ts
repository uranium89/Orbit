import { navigate } from './router';

/**
 * Small cross-page command bus: the palette can ask the projects page to open
 * its create form even when that page is not mounted yet.
 */
export const NEW_PROJECT_EVENT = 'orbit:new-project';

let pendingNewProject = false;

export function requestNewProject(): void {
  pendingNewProject = true;
  navigate('/projects');
  window.dispatchEvent(new Event(NEW_PROJECT_EVENT));
}

export function consumeNewProjectRequest(): boolean {
  const pending = pendingNewProject;
  pendingNewProject = false;
  return pending;
}
