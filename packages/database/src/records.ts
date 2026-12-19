import type { EvidenceDto, ProjectDto, QualityGateDto, RunDto, RunEventDto, RunStatus, RunTransitionDto, StoryDto, UserDto } from '@orbit/contracts';

export interface UserRecord extends UserDto {
  passwordHash: string;
}

export interface ProjectRecord extends ProjectDto {
  ownerId: string;
  repositoryPath: string;
}

export interface RunRecord extends RunDto {
  idempotencyKey: string;
  approvedCommitSha: string | null;
  reviewer: string;
  reviewSummary: string;
  leaseOwner: string | null;
  leaseUntil: string | null;
}

export interface ClaimedRun extends RunRecord {
  repositoryPath: string;
  defaultBranch: string;
  storyTitle: string;
  refinedStory: string;
}

export interface EvidenceRecord extends EvidenceDto {
  run: RunRecord;
}

export interface RunTransitionRecord extends RunTransitionDto {
  id: number;
  runId: string;
}

export function userDto(row: Record<string, unknown>): UserRecord {
  return {
    id: String(row.id),
    email: String(row.email),
    passwordHash: String(row.password_hash),
  };
}

export function projectDto(row: Record<string, unknown>): ProjectRecord {
  return {
    id: String(row.id),
    ownerId: String(row.owner_id),
    name: String(row.name),
    repositoryPath: String(row.repository_path),
    defaultBranch: String(row.default_branch),
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

export function storyDto(row: Record<string, unknown>): StoryDto {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    title: String(row.title),
    description: String(row.description),
    acceptanceCriteria: String(row.acceptance_criteria),
    refinedStory: String(row.refined_story),
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

export function runDto(row: Record<string, unknown>): RunRecord {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    storyId: String(row.story_id),
    status: row.status as RunRecord['status'],
    idempotencyKey: String(row.idempotency_key),
    attempt: Number(row.attempt),
    maxAttempts: Number(row.max_attempts),
    leaseOwner: row.lease_owner === null ? null : String(row.lease_owner),
    leaseUntil: row.lease_until === null ? null : new Date(String(row.lease_until)).toISOString(),
    branchName: String(row.branch_name),
    commitSha: row.commit_sha === null ? null : String(row.commit_sha),
    baseCommitSha: row.base_commit_sha === null || row.base_commit_sha === undefined ? null : String(row.base_commit_sha),
    approvedCommitSha: row.approved_commit_sha === null ? null : String(row.approved_commit_sha),
    mergedCommitSha: row.merged_commit_sha === null ? null : String(row.merged_commit_sha),
    reviewStatus: row.review_status as RunRecord['reviewStatus'],
    reviewer: String(row.reviewer),
    reviewSummary: String(row.review_summary),
    humanApproval:
      row.approved_by === null
        ? null
        : {
            userId: String(row.approved_by),
            approvedAt: new Date(String(row.approved_at)).toISOString(),
          },
    error: row.error === null ? null : String(row.error),
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

export function claimedRunDto(row: Record<string, unknown>): ClaimedRun {
  return {
    ...runDto(row),
    repositoryPath: String(row.repository_path),
    defaultBranch: String(row.default_branch),
    storyTitle: String(row.story_title),
    refinedStory: String(row.refined_story),
  };
}

export function eventDto(row: Record<string, unknown>): RunEventDto {
  return {
    sequence: Number(row.sequence),
    type: String(row.type),
    payload: row.payload as Record<string, unknown>,
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

export function gateDto(row: Record<string, unknown>): QualityGateDto {
  return { id: String(row.id), status: row.status as QualityGateDto['status'], output: String(row.output) };
}

export function runTransitionDto(row: Record<string, unknown>): RunTransitionRecord {
  return {
    id: Number(row.id),
    runId: String(row.run_id),
    fromStatus: row.from_status === null ? null : (row.from_status as RunStatus),
    toStatus: row.to_status as RunStatus,
    cause: String(row.cause),
    actorType: row.actor_type as RunTransitionDto['actorType'],
    actorId: String(row.actor_id),
    attempt: Number(row.attempt),
    detail: row.detail as Record<string, unknown>,
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}
