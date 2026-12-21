import { describe, expect, it } from 'vitest';

import { parseRoute } from '../../apps/web/src/router';

describe('hash router', () => {
  it.each([
    ['', { name: 'projects' }],
    ['#/projects', { name: 'projects' }],
    ['#/projects/project-1', { name: 'project', id: 'project-1' }],
    ['#/projects/project-1/stories', { name: 'projectStories', id: 'project-1' }],
    ['#/projects/project-1/runs', { name: 'projectRuns', id: 'project-1' }],
    ['#/runs/run-1', { name: 'run', id: 'run-1' }],
  ])('parses %j as the matching route', (hash, expected) => {
    expect(parseRoute(hash)).toEqual(expected);
  });

  it('keeps an unknown project section on the overview instead of inventing a page', () => {
    expect(parseRoute('#/projects/project-1/settings')).toEqual({ name: 'project', id: 'project-1' });
    expect(parseRoute('#/projects/project-1/stories/extra')).toEqual({ name: 'projectStories', id: 'project-1' });
  });

  it('falls back to the projects index for an unknown or incomplete hash', () => {
    expect(parseRoute('#/runs')).toEqual({ name: 'projects' });
    expect(parseRoute('#/nope/1')).toEqual({ name: 'projects' });
  });
});
