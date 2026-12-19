import { describe, expect, it } from 'vitest';

import { openApiDocument } from '../../packages/contracts/src/openapi';

describe('OpenAPI public contract', () => {
  it('documents authentication, idempotent dispatch, evidence, approval and merge', () => {
    expect(openApiDocument.openapi).toBe('3.1.0');
    for (const path of ['/auth/login', '/projects', '/projects/{projectId}/stories', '/stories/{storyId}/runs', '/runs/{runId}/events', '/runs/{runId}/evidence', '/runs/{runId}/approval', '/runs/{runId}/merge']) {
      expect(openApiDocument.paths).toHaveProperty(path);
    }
    expect(openApiDocument.paths['/stories/{storyId}/runs'].post.parameters).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Idempotency-Key', required: true })]));
  });
});
