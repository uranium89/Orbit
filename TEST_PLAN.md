# Orbit issue #5 test plan

## Scope

This plan covers isolated worker execution of the `fa` agent (or the deterministic fake agent), `fa --mode json` / `--mode rpc` argument construction, incremental JSONL/RPC-safe parsing, ordered event persistence and replay, workspace/credential/network/resource/Docker privilege boundaries, redaction before persistence or display, and malformed, partial, oversized or out-of-order agent records.

Thresholds: unit suite ≤ 10 seconds; component, functional and security suites ≤ 60 seconds each after the PostgreSQL test image is available; property tests 200 generated cases per property; fuzz tests are time-boxed to 5 seconds each. No live model call, remote target or production credential is used.

| # | Type | Status | Command or artifact | Reason |
| --- | --- | --- | --- | --- |
| 1 | Unit tests | run | `npm run test:unit` | JSONL framing and bounds, agent-record ordering, allowlisted environment, workspace confinement, `prlimit` wrapping, redaction, and the merge-policy regression. |
| 2 | Component tests | run | `npm run test:component` | Real PostgreSQL testcontainer: the deterministic fake agent completes a run through gates and independent review to `AWAITING_APPROVAL`, events are ordered and replayable, and malformed agent output retries instead of advancing run state. |
| 3 | Functional tests | run | `npm run test:functional` | Existing authenticated project/story sharing and denial behavior still hold. |
| 4 | Contract tests | run | `npm run test:contract` | Real `fa` argv for `json` and `rpc` without model access; child environment excludes secrets/Docker/database values; HOME/TMPDIR stay in the workspace; malformed, oversized and post-terminal records do not crash; a hard file-size rlimit is enforced. |
| 5 | Acceptance tests | skip | none | This checkout has no `scripts/acceptance.mjs`; the worker vertical slice is covered by the component suite. |
| 6 | Regression tests | run | `npx vitest run tests/domain/run-policy.spec.ts` | The fail-closed, human-approved merge policy is unchanged. |
| 7 | Smoke tests | skip | `npm run test:smoke` | No Compose service, port or health-check change. |
| 8 | Fuzz tests | run | `npm run test:fuzz` | Arbitrary chunk sequences through `JsonlParser` and `AgentRecordStream` never throw and keep bounded errors; existing DTO/config corpus still runs. |
| 9 | Property-based tests | run | `npm run test:property` | Chunk-boundary invariance, oversized-line recovery, terminal-record ordering, redaction idempotence/shape preservation, and run-state properties. |
| 10 | Mutation tests | skip | `npm run test:unit` | No mutation baseline is configured. |
| 11 | Formal verification | skip | `npm run test:property` | Run-state status pairs are checked exhaustively; no TLA/TLC tooling exists. |
| 12 | Static analysis | run | `npm run typecheck` | Strict TypeScript across API, worker, database, contracts and tests. |
| 13 | Lint tests | skip | none | The repository has no ESLint configuration. |
| 14 | Coverage tests | skip | `npm run test:unit` | No coverage threshold is configured. |
| 15 | Performance tests | skip | none | No benchmark baseline exists; resource safety is enforced by rlimits and bounded buffers, not throughput targets. |
| 16 | Benchmark tests | skip | none | No hot-path benchmark baseline exists. |
| 17 | Usability tests | skip | `README.md` | README documents agent isolation and event replay; no interactive workflow changed. |
| 18 | UI/UX tests | skip | none | No web UI behavior changed. |
| 19 | Penetration tests | run | `npm run test:security` | Unauthenticated and IDOR matrices for project, story, run, event, evidence, approval and merge surfaces still pass. |
| 20 | Threat modeling | run | Design `securityReview`; `git diff --check`; secret inspection | Agent input is untrusted: env allowlist, workspace-local HOME/TMPDIR/XDG, path/symlink checks, argv-only spawn, rlimits, process-group timeout, bounded/redacted records, sanitized event names, capped parser errors. Docker socket/env and database credentials are absent from the child. |

## Contract-first checks

- `npx vitest run tests/domain/jsonl.spec.ts tests/unit/isolation.spec.ts tests/contract/fa-adapter.spec.ts` failed before implementation (`9 failed | 2 passed`): `AgentRecordStream` was not exported, oversized JSONL still threw, the isolation module did not exist, and no rlimit wrapper was applied.

## Real-artifact evidence

- `npm run typecheck` passes.
- `npm run test:unit` passes: 9 files, 53 tests.
- `npm run test:contract` passes: 5 files, 32 tests.
- `npm run test:fuzz` passes: 3 files, 6 tests.
- `npm run test:property` passes: 3 files, 13 tests.
- `npm run test:component` passes against a real PostgreSQL testcontainer: 3 files, 21 tests.
- `npm run test:functional` passes against a real PostgreSQL testcontainer: 2 files, 5 tests.
- `npm run test:security` passes against a real PostgreSQL testcontainer: 1 file, 4 tests.

## Issue #6: quality gates, review evidence and human-approved merge

Scope: gate execution/persistence, independent review evidence, exact diff and commit evidence, explicit human approval, authorized merge/push, and fail-closed authorization across core, API, worker and Git boundaries.

| # | Type | Status | Command or artifact | Reason |
| --- | --- | --- | --- | --- |
| 1 | Unit tests | run | `npm run test:unit` | Merge-policy regression plus new readiness/freshness policy cases. |
| 2 | Component tests | run | `npm run test:component` | Real PostgreSQL: worker records base commit, gates, review and diff; store enforces approval before merge. |
| 3 | Functional tests | run | `npm run test:functional` | Real API + bare git repository: approval-to-merge/push, denial before approval, forged commit approval. |
| 4 | Contract tests | run | `npm run test:contract` | OpenAPI refs resolve after documenting RunDto, QualityGate and Evidence. |
| 6 | Regression tests | run | `npx vitest run tests/domain/run-policy.spec.ts` | Existing canMerge denial cases unchanged; authorizeMerge freshness cases added. |
| 8 | Fuzz tests | skip | `npm run test:fuzz` | No parser or agent-record code changed in this issue. |
| 9 | Property-based tests | run | `npm run test:property` | Run-state and redaction properties still hold. |
| 12 | Static analysis | run | `npm run typecheck` | Strict TypeScript across API, worker, web, database, contracts and tests. |
| 18 | UI/UX tests | run (build) | `npm run build -w @orbit/web` | Run page exposes gates, review, exact diff, proposed commit and approval/merge actions; verified by production build and typecheck. |
| 19 | Penetration tests | run | `npm run test:security` | Forged/member approval, approval before review, stale base diff, rewritten run branch and credential-environment boundary. |
| 20 | Threat modeling | run | Design `securityReview`; `git diff --check`; secret inspection | Approval bound to commit, base freshness re-checked at merge, git config/credential helpers disabled, safe error messages, denial events audited. |

Contract-first check: `npx vitest run tests/domain/run-policy.spec.ts` failed before implementation (`6 failed | 5 passed`: `authorizeMerge`/`mergeReadiness` not exported) and passes after (11 tests).

Real-artifact evidence:
- `npm run typecheck` passes.
- `npm run test:unit` passes: 9 files, 59 tests.
- `npm run test:contract` passes: 5 files, 32 tests.
- `npm run test:property` passes: 3 files, 13 tests.
- `npm run test:component` passes against a real PostgreSQL testcontainer: 3 files, 22 tests (including an agent rewriting `.orbit.yml`; the gates from the reviewed base still run).
- `npm run test:functional` passes against a real PostgreSQL testcontainer: 3 files, 8 tests.
- `npm run test:security` passes against a real PostgreSQL testcontainer: 2 files, 9 tests.
- `npm run build -w @orbit/web` passes.
