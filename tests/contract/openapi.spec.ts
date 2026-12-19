import { describe, expect, it } from 'vitest';

import { openApiDocument } from '../../packages/contracts/src/openapi';

describe('OpenAPI public contract', () => {
  it('documents authentication, project/story retrieval, configuration, idempotent dispatch, evidence, approval and merge', () => {
    expect(openApiDocument.openapi).toBe('3.1.0');
    for (const path of [
      '/auth/login',
      '/projects',
      '/projects/{projectId}',
      '/projects/{projectId}/config',
      '/projects/{projectId}/stories',
      '/projects/{projectId}/stories/{storyId}',
      '/stories/{storyId}/runs',
      '/runs/{runId}',
      '/runs/{runId}/events',
      '/runs/{runId}/transitions',
      '/runs/{runId}/evidence',
      '/runs/{runId}/approval',
      '/runs/{runId}/merge',
    ]) {
      expect(openApiDocument.paths).toHaveProperty(path);
    }
    expect(openApiDocument.paths['/stories/{storyId}/runs'].post.parameters).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'Idempotency-Key', required: true })]),
    );
    expect(openApiDocument.paths['/projects/{projectId}'].get.responses['404']).toBeDefined();
    expect(openApiDocument.paths['/projects/{projectId}/stories/{storyId}'].get.parameters).toHaveLength(2);
    expect(openApiDocument.paths['/projects/{projectId}/config'].get.responses['400']).toBeDefined();
  });

  it('documents response DTOs for every project and story route', () => {
    expect(openApiDocument.paths['/projects'].get.responses['200']).toMatchObject({
      content: { 'application/json': { schema: { $ref: '#/components/schemas/ProjectList' } } },
    });
    expect(openApiDocument.paths['/projects'].post.responses['201']).toMatchObject({
      content: { 'application/json': { schema: { $ref: '#/components/schemas/ProjectResponse' } } },
    });
    expect(openApiDocument.paths['/projects/{projectId}/stories'].get.responses['200']).toMatchObject({
      content: { 'application/json': { schema: { $ref: '#/components/schemas/StoryList' } } },
    });
    expect(openApiDocument.paths['/projects/{projectId}/stories'].post.responses['201']).toMatchObject({
      content: { 'application/json': { schema: { $ref: '#/components/schemas/StoryResponse' } } },
    });
    expect(openApiDocument.components.schemas.OrbitConfig.properties.version).toEqual({ type: 'integer', enum: [1] });
  });
});
