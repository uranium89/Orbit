# Orbit issue #1 test plan

## Scope

This plan covers the deployable TypeScript workspace and local Linux Docker Compose foundation: validated configuration, versioned PostgreSQL migrations, container health, and setup documentation. Product workflows and agent execution are explicitly outside this issue; their existing tests must remain unchanged and green.

Thresholds: unit suite ≤ 10 seconds; Compose smoke suite ≤ 60 seconds after images are built. Smoke evidence must include the real HTTP status and JSON body from `GET /health/ready`.

| # | Type | Status | Command or artifact | Reason |
| --- | --- | --- | --- | --- |
| 1 | Unit tests | run | `npm run test:unit` | Environment validation is new logic and the existing merge-policy/domain tests are permanent safety regressions. |
| 2 | Component tests | run | `npm run test:component` | Exercise migrations and API readiness against a real PostgreSQL testcontainer. |
| 3 | Functional tests | skip | none | Login-to-merge and other product workflows are outside issue #1. |
| 4 | Contract tests | run | `npm run test:contract` | Preserve the existing unauthenticated liveness and OpenAPI contracts. |
| 5 | Acceptance tests | run | `npm run test:smoke` | The issue's deployment acceptance scenario is a clean Compose boot with healthy PostgreSQL, API, worker, and web services. |
| 6 | Regression tests | covered | `npm run test:unit` and `npm run test:contract` | Existing merge-policy and liveness tests pin behavior that this foundation change must not break. |
| 7 | Smoke tests | run | `npm run test:smoke` | Check Compose health states, web response, liveness, and the real database-backed readiness response. |
| 8 | Fuzz tests | skip | `tests/unit/config.spec.ts` | Configuration has discrete missing/malformed cases, not a new parser or seed-corpus fuzzing surface. |
| 9 | Property-based tests | skip | none | No algorithmic invariant or state machine changes; fixed valid/invalid configuration examples cover the boundary. |
| 10 | Mutation tests | skip | `npm run test:unit` | Merge authorization and run-state implementation are untouched; no new high-risk algorithm warrants a mutation run. |
| 11 | Formal verification | skip | none | No critical algorithm or state machine is introduced. |
| 12 | Static analysis | run | `npm run typecheck` | All application and test TypeScript, including TSX, must remain strict. |
| 13 | Lint tests | skip | none | The existing repository has no ESLint configuration; no new lint rule is part of this deployment fix. |
| 14 | Coverage tests | skip | `npm run test:unit` | No coverage thresholds are configured and issue #1 changes infrastructure wiring rather than core domain coverage. |
| 15 | Performance tests | skip | none | No performance-sensitive code or service SLO changes; smoke only has a startup deadline. |
| 16 | Benchmark tests | skip | none | No hot path or stored benchmark baseline is affected. |
| 17 | Usability tests | skip | `README.md` | Product onboarding is excluded; setup usability is checked by executing the documented commands. |
| 18 | UI/UX tests | skip | `npm run build -w @orbit/web` | Only the minimal web bootstrap is added; product UI behavior and visual design are outside this issue. |
| 19 | Penetration tests | run | `npm run test:unit && npm audit --audit-level=high` | Test fail-closed credentials/configuration and audit the locked dependency graph; no remote target is involved. |
| 20 | Threat modeling | run | README security boundaries; `git diff --check` and secret/diff inspection | Env interpolation, database credentials, container users, published ports, and migration input are the new trust boundaries. |

## Contract-first checks

Before implementation:

- `npx vitest run tests/unit/config.spec.ts` must fail because raw Zod errors do not name environment variables and the worker health port does not exist.
- `test -f compose.yaml && test -f packages/database/migrations/001_initial.sql && test -f scripts/smoke.mjs && test -f README.md` must fail because the deployment artifacts are absent.
- The existing `npm run typecheck` failure caused by missing DOM types is recorded in Recon and must be resolved as part of making the web bootstrap buildable.

## Real-artifact evidence

Run `docker compose up --build -d`, inspect `docker compose ps`, then run `npm run test:smoke`. Record the actual readiness HTTP status/body and service health. Stop the stack with `docker compose down` after evidence is captured; use `docker compose down -v` only when intentionally deleting the local database and repository volumes.
