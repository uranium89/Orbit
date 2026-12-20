import type { ApiError, EvidenceDto, OrbitConfig, ProjectDto, RunDto, RunEventDto, RunTransitionDto, StoryDto, UserDto } from '@orbit/contracts';

export class ApiRequestError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'ApiRequestError';
    this.code = code;
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  const response = await fetch(path, { ...init, headers, credentials: 'same-origin' });
  if (response.status === 204) return undefined as T;
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = (body as ApiError | null)?.error;
    throw new ApiRequestError(error?.code ?? 'REQUEST_FAILED', error?.message ?? `Request failed with status ${response.status}.`, response.status);
  }
  return body as T;
}

export interface StoryInput {
  title: string;
  description: string;
  acceptanceCriteria: string;
}

export const api = {
  login: (email: string, password: string) => request<{ user: UserDto }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  logout: () => request<void>('/api/auth/logout', { method: 'POST' }),
  me: () => request<{ user: UserDto }>('/api/auth/me'),
  projects: () => request<{ projects: ProjectDto[] }>('/api/projects'),
  createProject: (name: string) => request<{ project: ProjectDto }>('/api/projects', { method: 'POST', body: JSON.stringify({ name }) }),
  stories: (projectId: string) => request<{ stories: StoryDto[] }>(`/api/projects/${projectId}/stories`),
  projectConfig: (projectId: string) => request<{ config: OrbitConfig }>(`/api/projects/${projectId}/config`),
  createStory: (projectId: string, input: StoryInput) =>
    request<{ story: StoryDto }>(`/api/projects/${projectId}/stories`, { method: 'POST', body: JSON.stringify(input) }),
  runs: (projectId: string) => request<{ runs: RunDto[] }>(`/api/projects/${projectId}/runs`),
  dispatch: (storyId: string, idempotencyKey: string) =>
    request<{ run: RunDto; idempotentReplay: boolean }>(`/api/stories/${storyId}/runs`, {
      method: 'POST',
      headers: { 'idempotency-key': idempotencyKey },
    }),
  run: (runId: string) => request<{ run: RunDto }>(`/api/runs/${runId}`),
  events: (runId: string, after = 0) => request<{ events: RunEventDto[] }>(`/api/runs/${runId}/events?after=${after}`),
  evidence: (runId: string) => request<{ evidence: EvidenceDto }>(`/api/runs/${runId}/evidence`),
  transitions: (runId: string) => request<{ transitions: RunTransitionDto[] }>(`/api/runs/${runId}/transitions`),
  approve: (runId: string, commitSha: string) =>
    request<{ run: RunDto }>(`/api/runs/${runId}/approval`, { method: 'POST', body: JSON.stringify({ commitSha }) }),
  merge: (runId: string, commitSha: string) => request<{ run: RunDto }>(`/api/runs/${runId}/merge`, { method: 'POST', body: JSON.stringify({ commitSha }) }),
};

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong.';
}
