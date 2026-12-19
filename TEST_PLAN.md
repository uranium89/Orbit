# Orbit issue #3 test plan

## Scope

This plan covers project and refined-story persistence, the public REST/OpenAPI request and response DTOs, the versioned `.orbit.yml` repository configuration contract, consistent validation errors, and project-scoped authorization on the new retrieval and configuration routes.

Thresholds: unit suite ≤ 10 seconds; component, functional, and security suites ≤ 60 seconds each after the PostgreSQL test image is available; fuzz tests are time-boxed to 5 seconds each. No remote target or production credential is used.

| # | Type | Status | Command or artifact | Reason |
| --- | --- | --- | --- | --- |
| 1 | Unit tests | run | `npm run test:unit` | Existing domain/unit suites including the `.orbit.yml` contract basics and the merge-policy regression. |
| 2 | Component tests | run | `npm run test:component` | Real PostgreSQL testcontainer: durable project/story retrieval across API instances, nested story id swapping, malformed DTOs with no partial writes, `.orbit.yml` valid/invalid/missing through the API. |
| 3 | Functional tests | run | `npm run test:functional` | End-to-end project sharing, cross-project denial, consistent validation errors, and configuration access. |
| 4 | Contract tests | run | `npm run test:contract` | Versioned `.orbit.yml` fixture corpus, response DTO schemas, OpenAPI schema/DTO alignment and `$ref` resolution. |
| 5 | Acceptance tests | skip | none | Compose topology is unchanged and this checkout has no `scripts/acceptance.mjs`; the same API and PostgreSQL boundary is covered by component and functional suites. |
| 6 | Regression tests | run | `npx vitest run tests/domain/run-policy.spec.ts` | Human-approved, fail-closed merge policy must remain unchanged. |
| 7 | Smoke tests | skip | `npm run test:smoke` | No Compose service, port, or health-check change. |
| 8 | Fuzz tests | run | `npm run test:fuzz` | Seed-corpus plus generated inputs for project/story request DTOs and `.orbit.yml`; each test is time-boxed to 5 seconds with a fixed seed. |
| 9 | Property-based tests | skip | `npm run test:fuzz` | The fuzz properties assert the same invariants (bounds, uniqueness, strict keys) over generated input; no separate property suite is needed. |
| 10 | Mutation tests | skip | `npm run test:unit` | No new high-risk algorithm; the merge-policy regression suite remains active. |
| 11 | Formal verification | skip | none | No new critical state machine or distributed protocol. |
| 12 | Static analysis | run | `npm run typecheck` | Strict TypeScript across API, database, contracts, and tests. |
| 13 | Lint tests | skip | none | The repository has no ESLint configuration. |
| 14 | Coverage tests | skip | `npm run test:unit` | No coverage threshold is configured. |
| 15 | Performance tests | skip | none | No performance-sensitive path changed; new reads use existing indexes. |
| 16 | Benchmark tests | skip | none | No hot-path benchmark baseline exists. |
| 17 | Usability tests | skip | `README.md` | Documentation is updated; no new interactive workflow. |
| 18 | UI/UX tests | skip | none | No web UI behavior changed. |
| 19 | Penetration tests | run | `npm run test:security` | Unauthenticated matrix and IDOR matrix extended to the project detail, nested story, and configuration routes, including id swapping. |
| 20 | Threat modeling | run | README security boundaries; `git diff --check`; secret/diff inspection | Trust boundaries are the session cookie, path/body identifiers, membership rows, and repository-controlled `.orbit.yml` content (bounded size/aliases, never executed by the config endpoint). |

## Contract-first checks

- `node --input-type=module -e "await import('./packages/contracts/src/orbit-config.ts'); await import('./packages/contracts/src/dtos.ts'); ..."` failed before implementation with `MISSING: safeParseOrbitConfig, OrbitConfigError, storyDtoSchema, projectDtoSchema`.
- `GET /api/projects/{projectId}`, `GET /api/projects/{projectId}/stories/{storyId}`, and `GET /api/projects/{projectId}/config` did not exist; the component and functional suites now assert their authorized behavior and their uniform `404` denial.

## Real-artifact evidence

- `npm run typecheck` passes.
- `npm run test:unit` passes.
- `npm run test:contract` passes (5 files, 30 tests).
- `npm run test:fuzz` passes (2 files, 4 tests).
- `npm run test:component` passes against a real PostgreSQL testcontainer (10 tests).
- `npm run test:functional` passes against a real PostgreSQL testcontainer (5 tests).
- `npm run test:security` passes against a real PostgreSQL testcontainer (4 tests).
