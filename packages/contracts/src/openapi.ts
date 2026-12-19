const errorResponse = {
  description: 'Error response',
  content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
};

const projectIdParameter = { name: 'projectId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } };
const storyIdParameter = { name: 'storyId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } };
const runIdParameter = { name: 'runId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } };

export const openApiDocument = {
  openapi: '3.1.0',
  info: { title: 'Orbit local software factory API', version: '1.0.0' },
  servers: [{ url: '/api' }],
  components: {
    securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: 'orbit_session' } },
    schemas: {
      Error: {
        type: 'object',
        additionalProperties: false,
        required: ['error'],
        properties: {
          error: {
            type: 'object',
            additionalProperties: false,
            required: ['code', 'message'],
            properties: {
              code: { type: 'string', minLength: 1, maxLength: 64 },
              message: { type: 'string', minLength: 1, maxLength: 500 },
              details: {},
            },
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
      ProjectDto: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'name', 'defaultBranch', 'createdAt'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string', minLength: 2, maxLength: 80 },
          defaultBranch: { type: 'string', minLength: 1, maxLength: 255 },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      ProjectResponse: {
        type: 'object',
        additionalProperties: false,
        required: ['project'],
        properties: { project: { $ref: '#/components/schemas/ProjectDto' } },
      },
      ProjectList: {
        type: 'object',
        additionalProperties: false,
        required: ['projects'],
        properties: { projects: { type: 'array', maxItems: 200, items: { $ref: '#/components/schemas/ProjectDto' } } },
      },
      StoryDto: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'projectId', 'title', 'description', 'acceptanceCriteria', 'refinedStory', 'createdAt'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          projectId: { type: 'string', format: 'uuid' },
          title: { type: 'string', minLength: 3, maxLength: 160 },
          description: { type: 'string', minLength: 10, maxLength: 10000 },
          acceptanceCriteria: { type: 'string', minLength: 3, maxLength: 10000 },
          refinedStory: { type: 'string', minLength: 1, maxLength: 30000 },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      StoryResponse: {
        type: 'object',
        additionalProperties: false,
        required: ['story'],
        properties: { story: { $ref: '#/components/schemas/StoryDto' } },
      },
      StoryList: {
        type: 'object',
        additionalProperties: false,
        required: ['stories'],
        properties: { stories: { type: 'array', maxItems: 200, items: { $ref: '#/components/schemas/StoryDto' } } },
      },
      OrbitGate: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'command', 'timeoutMs'],
        properties: {
          id: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,39}$' },
          command: { type: 'string', minLength: 1, maxLength: 500 },
          timeoutMs: { type: 'integer', minimum: 1000, maximum: 300000, default: 30000 },
        },
      },
      OrbitConfig: {
        type: 'object',
        additionalProperties: false,
        required: ['version', 'gates'],
        properties: {
          version: { type: 'integer', enum: [1] },
          gates: { type: 'array', minItems: 1, maxItems: 10, items: { $ref: '#/components/schemas/OrbitGate' } },
        },
      },
      OrbitConfigResponse: {
        type: 'object',
        additionalProperties: false,
        required: ['config'],
        properties: { config: { $ref: '#/components/schemas/OrbitConfig' } },
      },
    },
  },
  paths: {
    '/auth/login': { post: { requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/Login' } } } }, responses: { '200': { description: 'Logged in' }, '400': errorResponse, '401': errorResponse } } },
    '/auth/logout': { post: { security: [{ session: [] }], responses: { '204': { description: 'Logged out' }, '401': errorResponse } } },
    '/auth/me': { get: { security: [{ session: [] }], responses: { '200': { description: 'Current user' }, '401': errorResponse } } },
    '/projects': {
      get: { security: [{ session: [] }], responses: { '200': { description: 'Projects visible through membership', content: { 'application/json': { schema: { $ref: '#/components/schemas/ProjectList' } } } }, '401': errorResponse } },
      post: { security: [{ session: [] }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/Project' } } } }, responses: { '201': { description: 'Project created', content: { 'application/json': { schema: { $ref: '#/components/schemas/ProjectResponse' } } } }, '400': errorResponse, '401': errorResponse } },
    },
    '/projects/{projectId}': {
      get: { security: [{ session: [] }], parameters: [projectIdParameter], responses: { '200': { description: 'Project visible through membership', content: { 'application/json': { schema: { $ref: '#/components/schemas/ProjectResponse' } } } }, '400': errorResponse, '401': errorResponse, '404': errorResponse } },
    },
    '/projects/{projectId}/config': {
      get: { security: [{ session: [] }], parameters: [projectIdParameter], responses: { '200': { description: 'Validated .orbit.yml from the project default branch', content: { 'application/json': { schema: { $ref: '#/components/schemas/OrbitConfigResponse' } } } }, '400': errorResponse, '401': errorResponse, '404': errorResponse } },
    },
    '/projects/{projectId}/stories': {
      get: { security: [{ session: [] }], parameters: [projectIdParameter], responses: { '200': { description: 'Project stories', content: { 'application/json': { schema: { $ref: '#/components/schemas/StoryList' } } } }, '400': errorResponse, '401': errorResponse, '404': errorResponse } },
      post: { security: [{ session: [] }], parameters: [projectIdParameter], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/Story' } } } }, responses: { '201': { description: 'Story created', content: { 'application/json': { schema: { $ref: '#/components/schemas/StoryResponse' } } } }, '400': errorResponse, '401': errorResponse, '404': errorResponse } },
    },
    '/projects/{projectId}/stories/{storyId}': {
      get: { security: [{ session: [] }], parameters: [projectIdParameter, storyIdParameter], responses: { '200': { description: 'Refined story scoped to its project', content: { 'application/json': { schema: { $ref: '#/components/schemas/StoryResponse' } } } }, '400': errorResponse, '401': errorResponse, '404': errorResponse } },
    },
    '/stories/{storyId}/runs': { post: { security: [{ session: [] }], parameters: [storyIdParameter, { name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8, maxLength: 128 } }], responses: { '201': { description: 'Run queued' }, '200': { description: 'Existing run returned' }, '400': errorResponse, '401': errorResponse, '404': errorResponse, '409': errorResponse } } },
    '/runs/{runId}': { get: { security: [{ session: [] }], parameters: [runIdParameter], responses: { '200': { description: 'Run state' }, '401': errorResponse, '404': errorResponse } } },
    '/runs/{runId}/events': { get: { security: [{ session: [] }], parameters: [runIdParameter], responses: { '200': { description: 'JSON events or authenticated SSE replay' }, '401': errorResponse, '404': errorResponse } } },
    '/runs/{runId}/transitions': { get: { security: [{ session: [] }], parameters: [runIdParameter], responses: { '200': { description: 'Audited run status transitions with actor and cause' }, '401': errorResponse, '404': errorResponse } } },
    '/runs/{runId}/evidence': { get: { security: [{ session: [] }], parameters: [runIdParameter], responses: { '200': { description: 'Gates, review and exact diff' }, '401': errorResponse, '404': errorResponse } } },
    '/runs/{runId}/approval': { post: { security: [{ session: [] }], parameters: [runIdParameter], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/Commit' } } } }, responses: { '200': { description: 'Human approval recorded' }, '400': errorResponse, '401': errorResponse, '404': errorResponse, '409': errorResponse } } },
    '/runs/{runId}/merge': { post: { security: [{ session: [] }], parameters: [runIdParameter], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/Commit' } } } }, responses: { '200': { description: 'Approved commit merged and pushed' }, '400': errorResponse, '401': errorResponse, '404': errorResponse, '409': errorResponse } } },
  },
} as const;
