import { z } from 'zod';

export const runStatusSchema = z.enum([
  'QUEUED',
  'RUNNING',
  'TESTING',
  'AWAITING_APPROVAL',
  'MERGING',
  'MERGED',
  'FAILED',
]);
export type RunStatus = z.infer<typeof runStatusSchema>;

export const loginRequestSchema = z.object({
  email: z.string().trim().email().max(320),
  password: z.string().min(1).max(1024),
}).strict();

export const projectRequestSchema = z.object({
  name: z.string().trim().min(2).max(80),
}).strict();

export const storyRequestSchema = z.object({
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().min(10).max(10_000),
  acceptanceCriteria: z.string().trim().min(3).max(10_000),
}).strict();

export const idempotencyKeySchema = z.string().trim().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/);
export const commitShaSchema = z.string().regex(/^[0-9a-f]{40}$/);
export const approvalRequestSchema = z.object({ commitSha: commitShaSchema }).strict();
export const mergeRequestSchema = z.object({ commitSha: commitShaSchema }).strict();

export const agentRecordSchema = z.object({
  type: z.string().min(1).max(64),
}).loose();
export type AgentRecord = z.infer<typeof agentRecordSchema>;

export interface ApiError {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface UserDto {
  id: string;
  email: string;
}

export interface ProjectDto {
  id: string;
  name: string;
  defaultBranch: string;
  createdAt: string;
}

export interface StoryDto {
  id: string;
  projectId: string;
  title: string;
  description: string;
  acceptanceCriteria: string;
  refinedStory: string;
  createdAt: string;
}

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

export interface EvidenceDto {
  run: RunDto;
  gates: QualityGateDto[];
  review: { reviewer: string; status: 'pending' | 'approved' | 'rejected'; summary: string };
  diff: string;
  diffStat: string;
}
