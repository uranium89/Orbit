# Orbit issue #4 test plan

## Scope

This plan covers the explicit run state machine and its exhaustive edge set, append-only transition auditing with actor/cause, idempotent story dispatch under concurrency, queue leasing and worker-loss recovery, the shared retry ceiling, terminal failure handling, and the integration of the fail-closed merge policy with the run lifecycle.

Thresholds: unit suite ≤ 10 seconds; component, functional, and security suites ≤ 60 seconds each after the PostgreSQL test image is available; property tests 200 generated cases per property; fuzz tests are time-boxed to 5 seconds each. No remote target or production credential is used.

| # | Type | Status | Command or artifact | Reason |
| --- | --- | --- | --- | --- |
| 1 | Unit tests | run | `npm run test:unit` | Exhaustive status-pair matrix, terminal states, retry-budget arithmetic and invalid budgets, plus the merge-policy regression. |
| 2 | Component tests | run | `npm run test:component` | Real PostgreSQL testcontainer: concurrent duplicate dispatch, concurrent claims, lease renewal, retry ceiling, expired-lease reaping, repeated/illegal transitions, full merge lifecycle, and the transitions API. |
| 3 | Functional tests | run | `npm run test:functional` | Existing end-to-end project sharing and cross-project denial still hold with the new lifecycle write paths. |
| 4 | Contract tests | run | `npm run test:contract` | OpenAPI documents `/runs/{runId}/transitions`; existing DTO and `.orbit.yml` contracts are unchanged. |
| 5 | Acceptance tests | skip | none | Compose topology is unchanged and this checkout has no `scripts/acceptance.mjs`; the API/PostgreSQL boundary is covered by component and functional suites. |
| 6 | Regression tests | run | `npx vitest run tests/domain/run-policy.spec.ts` | Human-approved, fail-closed merge policy must remain unchanged; `beginMerge` still consults it. |
| 7 | Smoke tests | skip | `npm run test:smoke` | No Compose service, port, or health-check change. |
| 8 | Fuzz tests | run | `npm run test:fuzz` | Existing DTO/config fuzz corpus is unaffected by the lifecycle change. |
| 9 | Property-based tests | run | `npm run test:property` | New fast-check suites: declared edge set equals the legal set, terminal states absorb, reachability, random walks, and retry-ceiling monotonicity. |
| 10 | Mutation tests | skip | `npm run test:unit` | No mutation baseline is configured; transition logic is exhaustively enumerated instead. |
| 11 | Formal verification | skip | `npm run test:property` | All 49 status pairs are checked exhaustively by unit and property tests; no TLA/TLC tooling exists in this repository. |
| 12 | Static analysis | run | `npm run typecheck` | Strict TypeScript across API, worker, database, contracts, and tests. |
| 13 | Lint tests | skip | none | The repository has no ESLint configuration. |
| 14 | Coverage tests | skip | `npm run test:unit` | No coverage threshold is configured. |
| 15 | Performance tests | skip | none | Lease/queue queries use the existing `runs_queue_idx`; the reaper is bounded and index-ordered. No benchmark baseline exists. |
| 16 | Benchmark tests | skip | none | No hot-path benchmark baseline exists. |
| 17 | Usability tests | skip | `README.md` | The run lifecycle, lease, retry ceiling, and transitions endpoint are documented; no interactive workflow changed. |
| 18 | UI/UX tests | skip | none | No web UI behavior changed. |
| 19 | Penetration tests | run | `npm run test:security` | Unauthenticated and IDOR matrices extended to `/api/runs/{runId}/transitions`; non-members get the same `404` as other run routes. |
| 20 | Threat modeling | run | Design `securityReview`; `git diff --check`; secret/diff inspection | Transition detail stores only bounded causes, actor ids, attempt, commit sha, review status or redacted error; SQL is parameterized; worker writes require the lease owner; merge re-checks membership and human approval in-transaction. |

## Contract-first checks

- `npx vitest run tests/property` failed before implementation: `RUN_TRANSITIONS`, `isTerminalRunStatus`, and `retryDecision` were not exported by `packages/core/src/run-state.ts` (`"(0 , retryDecision) is not a function"`).
- `run_transitions`, `OrbitStore.reapExpiredRuns`, `OrbitStore.listTransitions`, and `GET /api/runs/{runId}/transitions` did not exist; the component suite now asserts their behavior against a real PostgreSQL instance.

## Real-artifact evidence

- `npm run typecheck` passes.
- `npm run test:unit` passes.
- `npm run test:contract` passes.
- `npm run test:property` passes.
- `npm run test:component` passes against a real PostgreSQL testcontainer.
- `npm run test:functional` passes against a real PostgreSQL testcontainer.
