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
