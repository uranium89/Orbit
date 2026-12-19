import { describe, expect, it } from 'vitest';

import {
  apiErrorSchema,
  openApiDocument,
  projectDtoSchema,
  projectListResponseSchema,
  projectResponseSchema,
  storyDtoSchema,
  storyListResponseSchema,
  storyResponseSchema,
} from '../../packages/contracts/src/index';

const project = { id: '6f3e9f2a-1c1d-4a5b-9c8d-2e7f4a6b8c0d', name: 'Orbit', defaultBranch: 'main', createdAt: '2025-01-02T03:04:05.000Z' };
const story = {
  id: '0b8e4f1c-2d3a-4e5f-8a9b-1c2d3e4f5a6b',
  projectId: project.id,
  title: 'Deliver a testable change',
  description: 'Create a small deterministic implementation with executable evidence.',
  acceptanceCriteria: 'Tests pass and a human can inspect the exact diff.',
  refinedStory:
    'Deliver a testable change\n\nCreate a small deterministic implementation with executable evidence.\n\nAcceptance criteria\nTests pass and a human can inspect the exact diff.',
  createdAt: '2025-01-02T03:05:06.000Z',
};

describe('public REST DTO contract', () => {
  it('accepts the documented project and story envelopes', () => {
    expect(projectResponseSchema.parse({ project })).toEqual({ project });
    expect(projectListResponseSchema.parse({ projects: [project] })).toEqual({ projects: [project] });
    expect(storyResponseSchema.parse({ story })).toEqual({ story });
    expect(storyListResponseSchema.parse({ stories: [story] })).toEqual({ stories: [story] });
    expect(
      apiErrorSchema.parse({
        error: { code: 'VALIDATION_ERROR', message: 'Check the submitted fields.', details: [{ path: ['name'], message: 'Too short' }] },
      }),
    ).toBeTruthy();
  });

  it.each([
    ['missing project name', () => projectDtoSchema.parse({ ...project, name: undefined })],
    ['unknown project field', () => projectDtoSchema.parse({ ...project, repositoryPath: '/data/repositories/secret.git' })],
    ['non-uuid project id', () => projectDtoSchema.parse({ ...project, id: 'not-a-uuid' })],
    ['non-ISO createdAt', () => projectDtoSchema.parse({ ...project, createdAt: '2025-01-02' })],
    ['story without project', () => storyDtoSchema.parse({ ...story, projectId: undefined })],
    ['story with unknown field', () => storyDtoSchema.parse({ ...story, ownerId: project.id })],
    ['oversized story title', () => storyDtoSchema.parse({ ...story, title: 'x'.repeat(161) })],
    ['envelope with extra key', () => projectResponseSchema.parse({ project, ok: true })],
    ['error without code', () => apiErrorSchema.parse({ error: { message: 'broken' } })],
  ] as [string, () => unknown][])('rejects malformed %s', (_label, parse) => {
    expect(parse).toThrow();
  });

  it('keeps OpenAPI response schemas aligned with the runtime DTOs', () => {
    const schemas = openApiDocument.components.schemas;
    expect(Object.keys(schemas.ProjectDto.properties).sort()).toEqual(Object.keys(projectDtoSchema.shape).sort());
    expect(Object.keys(schemas.StoryDto.properties).sort()).toEqual(Object.keys(storyDtoSchema.shape).sort());
    expect([...schemas.ProjectDto.required].sort()).toEqual(Object.keys(projectDtoSchema.shape).sort());
    expect([...schemas.StoryDto.required].sort()).toEqual(Object.keys(storyDtoSchema.shape).sort());
    expect(schemas.ProjectResponse.properties.project).toEqual({ $ref: '#/components/schemas/ProjectDto' });
    expect(schemas.StoryResponse.properties.story).toEqual({ $ref: '#/components/schemas/StoryDto' });
  });

  it('resolves every $ref used by the OpenAPI document', () => {
    const schemas = openApiDocument.components.schemas as Record<string, unknown>;
    const refs: string[] = [];
    const visit = (value: unknown): void => {
      if (Array.isArray(value)) return value.forEach(visit);
      if (!value || typeof value !== 'object') return;
      for (const [key, child] of Object.entries(value)) {
        if (key === '$ref' && typeof child === 'string') refs.push(child.replace('#/components/schemas/', ''));
        else visit(child);
      }
    };
    visit(openApiDocument);
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) expect(schemas, ref).toHaveProperty(ref);
  });
});
