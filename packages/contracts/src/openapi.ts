const errorResponse = {
  description: 'Error response',
  content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
};

export const openApiDocument = {
  openapi: '3.1.0',
  info: { title: 'Orbit local software factory API', version: '1.0.0' },
  servers: [{ url: '/api' }],
  components: {
    securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: 'orbit_session' } },
    schemas: {
      Error: {
        type: 'object',
        required: ['error'],
        properties: {
          error: {
            type: 'object',
            required: ['code', 'message'],
            properties: { code: { type: 'string' }, message: { type: 'string' } },
          },
        },
      },
      Login: {
        type: 'object',
        additionalProperties: false,
        required: ['email', 'password'],
        properties: { email: { type: 'string', format: 'email' }, password: { type: 'string', minLength: 1 } },
      },
      Project: {
        type: 'object',
        additionalProperties: false,
        required: ['name'],
        properties: { name: { type: 'string', minLength: 2, maxLength: 80 } },
      },
      Story: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'description', 'acceptanceCriteria'],
        properties: {
          title: { type: 'string', minLength: 3, maxLength: 160 },
          description: { type: 'string', minLength: 10, maxLength: 10000 },
          acceptanceCriteria: { type: 'string', minLength: 3, maxLength: 10000 },
        },
      },
      Commit: {
        type: 'object',
        additionalProperties: false,
        required: ['commitSha'],
        properties: { commitSha: { type: 'string', pattern: '^[0-9a-f]{40}$' } },
      },
    },
  },
  paths: {
    '/auth/login': { post: { requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/Login' } } } }, responses: { '200': { description: 'Logged in' }, '401': errorResponse } } },
    '/auth/logout': { post: { security: [{ session: [] }], responses: { '204': { description: 'Logged out' }, '401': errorResponse } } },
    '/auth/me': { get: { security: [{ session: [] }], responses: { '200': { description: 'Current user' }, '401': errorResponse } } },
    '/projects': {
      get: { security: [{ session: [] }], responses: { '200': { description: 'Projects visible through membership' }, '401': errorResponse } },
      post: { security: [{ session: [] }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/Project' } } } }, responses: { '201': { description: 'Project created' }, '400': errorResponse } },
    },
    '/projects/{projectId}/stories': {
      get: { security: [{ session: [] }], parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }], responses: { '200': { description: 'Project stories' }, '404': errorResponse } },
      post: { security: [{ session: [] }], parameters: [{ name: 'projectId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/Story' } } } }, responses: { '201': { description: 'Story created' }, '404': errorResponse } },
    },
    '/stories/{storyId}/runs': { post: { security: [{ session: [] }], parameters: [{ name: 'storyId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }, { name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8, maxLength: 128 } }], responses: { '201': { description: 'Run queued' }, '200': { description: 'Existing run returned' }, '409': errorResponse } } },
    '/runs/{runId}': { get: { security: [{ session: [] }], parameters: [{ name: 'runId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }], responses: { '200': { description: 'Run state' }, '404': errorResponse } } },
    '/runs/{runId}/events': { get: { security: [{ session: [] }], parameters: [{ name: 'runId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }], responses: { '200': { description: 'JSON events or authenticated SSE replay' }, '404': errorResponse } } },
    '/runs/{runId}/evidence': { get: { security: [{ session: [] }], parameters: [{ name: 'runId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }], responses: { '200': { description: 'Gates, review and exact diff' }, '404': errorResponse } } },
    '/runs/{runId}/approval': { post: { security: [{ session: [] }], parameters: [{ name: 'runId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/Commit' } } } }, responses: { '200': { description: 'Human approval recorded' }, '409': errorResponse } } },
    '/runs/{runId}/merge': { post: { security: [{ session: [] }], parameters: [{ name: 'runId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/Commit' } } } }, responses: { '200': { description: 'Approved commit merged and pushed' }, '409': errorResponse } } },
  },
} as const;
