import { z } from 'zod';

export const runStatusSchema = z.enum(['QUEUED', 'RUNNING', 'TESTING', 'AWAITING_APPROVAL', 'MERGING', 'MERGED', 'FAILED']);
export type RunStatus = z.infer<typeof runStatusSchema>;

export const loginRequestSchema = z
  .object({
    email: z.string().trim().email().max(320),
    password: z.string().min(1).max(1024),
  })
  .strict();

export const projectRequestSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
  })
  .strict();

export const storyRequestSchema = z
  .object({
    title: z.string().trim().min(3).max(160),
    description: z.string().trim().min(10).max(10_000),
    acceptanceCriteria: z.string().trim().min(3).max(10_000),
  })
  .strict();

export const projectParamsSchema = z.object({ projectId: z.uuid() }).strict();
export const storyParamsSchema = z.object({ storyId: z.uuid() }).strict();
export const projectStoryParamsSchema = z.object({ projectId: z.uuid(), storyId: z.uuid() }).strict();
export const runParamsSchema = z.object({ runId: z.uuid() }).strict();

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(8)
  .max(128)
  .regex(/^[A-Za-z0-9._:-]+$/);
export const commitShaSchema = z.string().regex(/^[0-9a-f]{40}$/);
export const approvalRequestSchema = z.object({ commitSha: commitShaSchema }).strict();
export const mergeRequestSchema = z.object({ commitSha: commitShaSchema }).strict();

export const agentRecordSchema = z
  .object({
    type: z.string().min(1).max(64),
  })
  .loose();
export type AgentRecord = z.infer<typeof agentRecordSchema>;

export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string().min(1).max(64),
    message: z.string().min(1).max(500),
    details: z.unknown().optional(),
  }),
});
export type ApiError = z.infer<typeof apiErrorSchema>;

export const userDtoSchema = z
  .object({
    id: z.uuid(),
    email: z.string().email().max(320),
  })
  .strict();
export type UserDto = z.infer<typeof userDtoSchema>;

// Response DTOs are the single source of truth for the public REST contract;
// TypeScript types are derived so hand-written interfaces cannot drift.
export const projectDtoSchema = z
  .object({
    id: z.uuid(),
    name: z.string().min(2).max(80),
    defaultBranch: z.string().min(1).max(255),
    createdAt: z.iso.datetime(),
  })
  .strict();
export type ProjectDto = z.infer<typeof projectDtoSchema>;

export const storyDtoSchema = z
  .object({
    id: z.uuid(),
    projectId: z.uuid(),
    title: z.string().min(3).max(160),
    description: z.string().min(10).max(10_000),
    acceptanceCriteria: z.string().min(3).max(10_000),
    refinedStory: z.string().min(1).max(30_000),
    createdAt: z.iso.datetime(),
  })
  .strict();
export type StoryDto = z.infer<typeof storyDtoSchema>;

export const projectResponseSchema = z.object({ project: projectDtoSchema }).strict();
export const projectListResponseSchema = z.object({ projects: z.array(projectDtoSchema).max(200) }).strict();
export const storyResponseSchema = z.object({ story: storyDtoSchema }).strict();
export const storyListResponseSchema = z.object({ stories: z.array(storyDtoSchema).max(200) }).strict();

export interface QualityGateDto {
  id: string;
  status: 'pending' | 'passed' | 'failed';
  output: string;
}

export interface RunDto {
  id: string;
  projectId: string;
  storyId: string;
  status: RunStatus;
  attempt: number;
  maxAttempts: number;
  branchName: string;
  commitSha: string | null;
  baseCommitSha: string | null;
  mergedCommitSha: string | null;
  reviewStatus: 'pending' | 'approved' | 'rejected';
  humanApproval: { userId: string; approvedAt: string } | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RunEventDto {
  sequence: number;
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

/** One audited run status change: who or what moved the run, and why. */
export interface RunTransitionDto {
  fromStatus: RunStatus | null;
  toStatus: RunStatus;
  cause: string;
  actorType: 'user' | 'worker' | 'system';
  actorId: string;
  attempt: number;
  detail: Record<string, unknown>;
  createdAt: string;
}

export interface EvidenceDto {
  run: RunDto;
  gates: QualityGateDto[];
  review: { reviewer: string; status: 'pending' | 'approved' | 'rejected'; summary: string };
  diff: string;
  diffStat: string;
}
