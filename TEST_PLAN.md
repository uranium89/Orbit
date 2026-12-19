# Orbit issue #2 test plan

## Scope

This plan covers local authentication, persistent PostgreSQL sessions, project membership, and one project-scoped authorization policy across project, story, run, event, evidence, approval, and merge routes. It also covers IDOR and cross-project isolation in the local test environment.

Thresholds: unit suite ≤ 10 seconds; component, functional, and security suites ≤ 60 seconds each after the PostgreSQL test image is available. No remote target or production credential is used.

| # | Type | Status | Command or artifact | Reason |
| --- | --- | --- | --- | --- |
| 1 | Unit tests | run | `npm run test:unit` | Password hashing, session token hashing, cookie attributes, and existing merge-policy invariants. |
| 2 | Component tests | run | `npm run test:component` | Real PostgreSQL testcontainer verifies both migrations, membership-backed access, and denial of non-members. |
| 3 | Functional tests | run | `npm run test:functional` | Login/logout, session persistence across API instances, explicit project sharing, and identifier-swap denial. |
| 4 | Contract tests | run | `npm run test:contract` | Preserves the public liveness and OpenAPI contract. |
| 5 | Acceptance tests | skip | none | The issue's acceptance behavior is exercised by functional and security suites against the same local API and PostgreSQL boundary; Compose topology is unchanged. |
| 6 | Regression tests | run | `npx vitest run tests/domain/run-policy.spec.ts` | Human-approved, fail-closed merge policy must remain unchanged. |
| 7 | Smoke tests | skip | `npm run test:smoke` | No Compose service, port, or health-check change; product auth behavior is covered by testcontainer suites. |
| 8 | Fuzz tests | skip | none | No new untrusted parser was introduced; UUID and request bodies continue to use strict Zod schemas. |
| 9 | Property-based tests | skip | none | Membership is a simple set-membership invariant covered by concrete allow/deny cases. |
| 10 | Mutation tests | skip | `npm run test:unit` | No new high-risk algorithm beyond standard scrypt/SHA-256 primitives; the merge-policy regression suite remains active. |
| 11 | Formal verification | skip | none | No new critical state machine or distributed protocol. |
| 12 | Static analysis | run | `npm run typecheck` | Strict TypeScript across API, database, contracts, and tests. |
| 13 | Lint tests | skip | none | The repository has no ESLint configuration. |
| 14 | Coverage tests | skip | `npm run test:unit` | No coverage threshold is configured. |
| 15 | Performance tests | skip | none | No performance-sensitive path changed; membership adds indexed lookups. |
| 16 | Benchmark tests | skip | none | No hot-path benchmark baseline exists. |
| 17 | Usability tests | skip | `README.md` | Auth and authorization are documented; no new interactive workflow was added. |
| 18 | UI/UX tests | skip | none | No web UI behavior changed. |
| 19 | Penetration tests | run | `npm run test:security` | OWASP-focused unauthenticated matrix, cookie/session hardening, IDOR across every protected route, cross-project denial, and log-secret checks. |
| 20 | Threat modeling | run | README security boundaries; `git diff --check`; secret/diff inspection | Trust boundaries are the session cookie, path/body identifiers, membership rows, and configurable cookie transport. |

## Contract-first checks

- `npx vitest run tests/unit/auth.spec.ts` failed before implementation because `SESSION_TTL_SECONDS` and `sessionCookieOptions` did not exist.
- Membership tests initially failed until migration `002_project_members.sql` and membership-scoped store lookups were added.

## Real-artifact evidence

- `npm run typecheck` passes.
- `npm run test:unit` passes.
- `npm run test:component` passes against a real PostgreSQL testcontainer.
- `npm run test:functional` passes against a real PostgreSQL testcontainer.
- `npm run test:security` passes against a real PostgreSQL testcontainer.
- `npm run test:contract` passes.
