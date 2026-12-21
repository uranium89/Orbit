import type { OrbitConfig, ProjectDto, RunDto, StoryDto } from '@orbit/contracts';
import { useCallback, useEffect, useState } from 'react';

import { api, errorMessage } from '../api';

export interface ProjectData {
  project: ProjectDto | null;
  stories: StoryDto[] | null;
  runs: RunDto[] | null;
  gates: OrbitConfig['gates'] | null;
  error: string | null;
  reload: () => Promise<void>;
}

/**
 * One loader for the three project pages (overview, stories, runs). The counts
 * on the overview come from the same lists the dedicated pages render, so the
 * summary can never disagree with them.
 */
export function useProjectData(projectId: string): ProjectData {
  const [project, setProject] = useState<ProjectDto | null>(null);
  const [stories, setStories] = useState<StoryDto[] | null>(null);
  const [runs, setRuns] = useState<RunDto[] | null>(null);
  const [gates, setGates] = useState<OrbitConfig['gates'] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [projects, storyList, runList, config] = await Promise.all([
        api.projects(),
        api.stories(projectId),
        api.runs(projectId),
        // The gate contract is guidance, not a reason to hide the project.
        api.projectConfig(projectId).catch(() => null),
      ]);
      setProject(projects.projects.find((entry) => entry.id === projectId) ?? null);
      setStories(storyList.stories);
      setRuns(runList.runs);
      setGates(config?.config.gates ?? null);
      setError(null);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }, [projectId]);

  useEffect(() => {
    // Initial fetch on mount; the loader owns the async state updates.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return { project, stories, runs, gates, error, reload: load };
}
