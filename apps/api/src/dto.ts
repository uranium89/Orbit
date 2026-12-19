import type { ProjectDto, RunDto } from '@orbit/contracts';
import type { ProjectRecord, RunRecord } from '@orbit/database';

export function publicProject(project: ProjectRecord): ProjectDto {
  return { id: project.id, name: project.name, defaultBranch: project.defaultBranch, createdAt: project.createdAt };
}

export function publicRun(run: RunRecord): RunDto {
  return {
    id: run.id,
    projectId: run.projectId,
    storyId: run.storyId,
    status: run.status,
    attempt: run.attempt,
    maxAttempts: run.maxAttempts,
    branchName: run.branchName,
    commitSha: run.commitSha,
    baseCommitSha: run.baseCommitSha,
    mergedCommitSha: run.mergedCommitSha,
    reviewStatus: run.reviewStatus,
    humanApproval: run.humanApproval,
    error: run.error,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
  };
}
