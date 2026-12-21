# Orbit issue #5 test plan

## Scope

This plan covers isolated worker execution of the `fa` agent (or the deterministic fake agent), `fa --mode json` / `--mode rpc` argument construction, incremental JSONL/RPC-safe parsing, ordered event persistence and replay, workspace/credential/network/resource/Docker privilege boundaries, redaction before persistence or display, and malformed, partial, oversized or out-of-order agent records.

Thresholds: unit suite ≤ 10 seconds; component, functional and security suites ≤ 60 seconds each after the PostgreSQL test image is available; property tests 200 generated cases per property; fuzz tests are time-boxed to 5 seconds each. No live model call, remote target or production credential is used.

| #   | Type                 | Status | Command or artifact                                            | Reason                                                                                                                                                                                                                                                                                       |
| --- | -------------------- | ------ | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Unit tests           | run    | `npm run test:unit`                                            | JSONL framing and bounds, agent-record ordering, allowlisted environment, workspace confinement, `prlimit` wrapping, redaction, and the merge-policy regression.                                                                                                                             |
| 2   | Component tests      | run    | `npm run test:component`                                       | Real PostgreSQL testcontainer: the deterministic fake agent completes a run through gates and independent review to `AWAITING_APPROVAL`, events are ordered and replayable, and malformed agent output retries instead of advancing run state.                                               |
| 3   | Functional tests     | run    | `npm run test:functional`                                      | Existing authenticated project/story sharing and denial behavior still hold.                                                                                                                                                                                                                 |
| 4   | Contract tests       | run    | `npm run test:contract`                                        | Real `fa` argv for `json` and `rpc` without model access; child environment excludes secrets/Docker/database values; HOME/TMPDIR stay in the workspace; malformed, oversized and post-terminal records do not crash; a hard file-size rlimit is enforced.                                    |
| 5   | Acceptance tests     | skip   | none                                                           | This checkout has no `scripts/acceptance.mjs`; the worker vertical slice is covered by the component suite.                                                                                                                                                                                  |
| 6   | Regression tests     | run    | `npx vitest run tests/domain/run-policy.spec.ts`               | The fail-closed, human-approved merge policy is unchanged.                                                                                                                                                                                                                                   |
| 7   | Smoke tests          | skip   | `npm run test:smoke`                                           | No Compose service, port or health-check change.                                                                                                                                                                                                                                             |
| 8   | Fuzz tests           | run    | `npm run test:fuzz`                                            | Arbitrary chunk sequences through `JsonlParser` and `AgentRecordStream` never throw and keep bounded errors; existing DTO/config corpus still runs.                                                                                                                                          |
| 9   | Property-based tests | run    | `npm run test:property`                                        | Chunk-boundary invariance, oversized-line recovery, terminal-record ordering, redaction idempotence/shape preservation, and run-state properties.                                                                                                                                            |
| 10  | Mutation tests       | skip   | `npm run test:unit`                                            | No mutation baseline is configured.                                                                                                                                                                                                                                                          |
| 11  | Formal verification  | skip   | `npm run test:property`                                        | Run-state status pairs are checked exhaustively; no TLA/TLC tooling exists.                                                                                                                                                                                                                  |
| 12  | Static analysis      | run    | `npm run typecheck`                                            | Strict TypeScript across API, worker, database, contracts and tests.                                                                                                                                                                                                                         |
| 13  | Lint tests           | skip   | none                                                           | The repository has no ESLint configuration.                                                                                                                                                                                                                                                  |
| 14  | Coverage tests       | skip   | `npm run test:unit`                                            | No coverage threshold is configured.                                                                                                                                                                                                                                                         |
| 15  | Performance tests    | skip   | none                                                           | No benchmark baseline exists; resource safety is enforced by rlimits and bounded buffers, not throughput targets.                                                                                                                                                                            |
| 16  | Benchmark tests      | skip   | none                                                           | No hot-path benchmark baseline exists.                                                                                                                                                                                                                                                       |
| 17  | Usability tests      | skip   | `README.md`                                                    | README documents agent isolation and event replay; no interactive workflow changed.                                                                                                                                                                                                          |
| 18  | UI/UX tests          | skip   | none                                                           | No web UI behavior changed.                                                                                                                                                                                                                                                                  |
| 19  | Penetration tests    | run    | `npm run test:security`                                        | Unauthenticated and IDOR matrices for project, story, run, event, evidence, approval and merge surfaces still pass.                                                                                                                                                                          |
| 20  | Threat modeling      | run    | Design `securityReview`; `git diff --check`; secret inspection | Agent input is untrusted: env allowlist, workspace-local HOME/TMPDIR/XDG, path/symlink checks, argv-only spawn, rlimits, process-group timeout, bounded/redacted records, sanitized event names, capped parser errors. Docker socket/env and database credentials are absent from the child. |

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

| #   | Type                 | Status      | Command or artifact                                            | Reason                                                                                                                                            |
| --- | -------------------- | ----------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Unit tests           | run         | `npm run test:unit`                                            | Merge-policy regression plus new readiness/freshness policy cases.                                                                                |
| 2   | Component tests      | run         | `npm run test:component`                                       | Real PostgreSQL: worker records base commit, gates, review and diff; store enforces approval before merge.                                        |
| 3   | Functional tests     | run         | `npm run test:functional`                                      | Real API + bare git repository: approval-to-merge/push, denial before approval, forged commit approval.                                           |
| 4   | Contract tests       | run         | `npm run test:contract`                                        | OpenAPI refs resolve after documenting RunDto, QualityGate and Evidence.                                                                          |
| 6   | Regression tests     | run         | `npx vitest run tests/domain/run-policy.spec.ts`               | Existing canMerge denial cases unchanged; authorizeMerge freshness cases added.                                                                   |
| 8   | Fuzz tests           | skip        | `npm run test:fuzz`                                            | No parser or agent-record code changed in this issue.                                                                                             |
| 9   | Property-based tests | run         | `npm run test:property`                                        | Run-state and redaction properties still hold.                                                                                                    |
| 12  | Static analysis      | run         | `npm run typecheck`                                            | Strict TypeScript across API, worker, web, database, contracts and tests.                                                                         |
| 18  | UI/UX tests          | run (build) | `npm run build -w @orbit/web`                                  | Run page exposes gates, review, exact diff, proposed commit and approval/merge actions; verified by production build and typecheck.               |
| 19  | Penetration tests    | run         | `npm run test:security`                                        | Forged/member approval, approval before review, stale base diff, rewritten run branch and credential-environment boundary.                        |
| 20  | Threat modeling      | run         | Design `securityReview`; `git diff --check`; secret inspection | Approval bound to commit, base freshness re-checked at merge, git config/credential helpers disabled, safe error messages, denial events audited. |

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

## Issue #7: responsive login-to-approval web workflow

Scope: the browser workflow from login through project/story creation, dispatch, live run monitoring (retries, failures, reconnects), gate/review/exact-diff inspection, explicit human approval and the separate merge action; responsive desktop/mobile layout, keyboard operation, loading/empty/error states, accessible status updates, unauthorized states, and the moderated usability script.

| #   | Type                | Status       | Command or artifact                                            | Reason                                                                                                                                                                                                       |
| --- | ------------------- | ------------ | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Unit tests          | run          | `npm run test:unit`                                            | Existing domain/unit invariants, including the merge-policy regression, still pass.                                                                                                                          |
| 2   | Component tests     | run          | `npm run test:component`                                       | The fake agent still drives a run through gates and review to `AWAITING_APPROVAL`; the browser flow relies on it.                                                                                            |
| 3   | Functional tests    | run          | `npm run test:functional`                                      | Authenticated sharing/denial behavior unchanged.                                                                                                                                                             |
| 4   | Contract tests      | run          | `npm run test:contract`                                        | The web consumes the existing DTOs plus the documented transitions route; the OpenAPI contract still resolves.                                                                                               |
| 6   | Regression tests    | run          | `npx vitest run tests/domain/run-policy.spec.ts`               | Merge stays fail closed with human approval.                                                                                                                                                                 |
| 12  | Static analysis     | run          | `npm run typecheck`                                            | Strict TypeScript over the new hook, pages and Playwright specs.                                                                                                                                             |
| 17  | Usability tests     | run (script) | `docs/usability-review.md`                                     | Moderated think-aloud script with tasks T1–T8, observation sheet and Nielsen heuristic ratings.                                                                                                              |
| 18  | UI/UX tests         | run          | `npm run test:ui`                                              | Chromium desktop and Pixel 7: complete login→project/story→dispatch→monitoring→approval→merge flow, keyboard skip link, responsive column/overflow checks.                                                   |
| 18  | Accessibility tests | run          | `npm run test:a11y`                                            | axe (WCAG 2 A/AA, 2.1 A/AA) on login, projects, project and awaiting-approval run pages.                                                                                                                     |
| 19  | Penetration tests   | run          | `npm run test:security`                                        | The UI hides privileged controls but the API authorization and IDOR matrix remains the authority.                                                                                                            |
| 20  | Threat modeling     | run          | Design `securityReview`; `git diff --check`; secret inspection | Untrusted agent output is rendered as text only; session stays in the HttpOnly cookie; browser tests use gitignored local credentials; merge keeps an explicit acknowledgement and fail-closed server check. |

Contract-first check: `npm run test:ui` failed before implementation (exit 1, `Error: No tests found`, after Playwright tried to load Vitest specs because no config or `testDir` existed).

Real-artifact evidence (Compose stack at http://127.0.0.1:8080, deterministic fake agent):

- `npm run typecheck` passes.
- `npm run test:unit` passes: 9 files, 59 tests (merge-policy regression included).
- `npm run test:contract` passes: 5 files, 32 tests.
- `npm run test:component` passes against a real PostgreSQL testcontainer: 3 files, 22 tests.
- `npm run test:functional` passes against a real PostgreSQL testcontainer: 3 files, 8 tests.
- `npm run test:security` passes against a real PostgreSQL testcontainer: 2 files, 9 tests.
- `npm run test:ui` passes in a real browser against Compose: 4 tests (Chromium desktop + Pixel 7) covering login, project/story creation, dispatch, live monitoring, gates/review/diff, approval, merge, keyboard skip link and no horizontal overflow.
- `npm run test:a11y` passes: 2 tests (desktop + mobile), axe WCAG 2 A/AA and 2.1 A/AA on login, projects, project and awaiting-approval run pages.
- `npm run build -w @orbit/web` passes.
- Deployment gaps found and fixed while driving the real stack: nginx forwarded `$host` without the public port, so the API's same-origin check rejected every browser mutation; the runtime image lacked `git`, so project creation and merge failed with `spawn git ENOENT`.

## Issue #8: automated CI and required quality/security verification

Scope: turn the plan into enforced, pull-request-blocking gates (`.github/workflows/ci.yml`), with deterministic artifacts: static analysis, lint/format, unit/regression, contract/fuzz/property, coverage, mutation, dependency audit, deployment smoke, read-only performance, browser UI and accessibility. The aggregate `ci-required` check is the single protected-branch status.

Documented environment for the latency limits: Linux x86_64 (kernel 7.0.0-1020-azure), 2 vCPU, 7.7 GiB RAM, Node 24.23.0, npm 12.2.3, Docker 29.1.3, and the Compose stack from `compose.yaml` (PostgreSQL 18.1, deterministic fake agent). No live model call, remote target or production credential is used.

| #   | Type                 | Status       | Command or artifact                                                               | Reason                                                                                                                                            |
| --- | -------------------- | ------------ | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Unit tests           | run          | `npm run test:unit`                                                               | Merge-policy regression plus all existing unit/domain invariants. Enforced at ≤ 10 s in CI.                                                       |
| 2   | Component tests      | run          | `npm run test:component`                                                          | Real PostgreSQL testcontainer: run queue, worker execution, API membership policy.                                                                |
| 3   | Functional tests     | run          | `npm run test:functional`                                                         | Real API + bare Git repository: approval-to-merge/push and denial paths.                                                                          |
| 4   | Contract tests       | run          | `npm run test:contract`                                                           | `fa` argv, OpenAPI refs, DTOs and the `.orbit.yml` fixture corpus.                                                                                |
| 5   | Acceptance tests     | run          | `npm run test:acceptance`                                                         | `scripts/acceptance.mjs` drives login → project/story → idempotent dispatch → gates/review → human approval → merge over HTTP.                    |
| 6   | Regression tests     | run          | `npx vitest run tests/domain/run-policy.spec.ts`                                  | The fail-closed, human-approved merge policy. Also mutation-tested.                                                                               |
| 7   | Smoke tests          | run          | `npm run test:smoke`                                                              | Compose services healthy, migrate exit 0, readiness and web page. Enforced at ≤ 60 s.                                                             |
| 8   | Fuzz tests           | run          | `npm run test:fuzz`                                                               | Arbitrary chunks through `JsonlParser`/`AgentRecordStream`, DTO and `.orbit.yml` corpora.                                                         |
| 9   | Property-based tests | run          | `npm run test:property`                                                           | Chunk-boundary invariance, oversized-line recovery, terminal ordering, redaction idempotence, run-state graph properties.                         |
| 10  | Mutation tests       | run          | `npm run test:mutation`                                                           | Stryker scoped to `packages/core/src/run-policy.ts` and `run-state.ts` (the fail-closed merge core), break threshold 80%.                         |
| 11  | Formal verification  | skip         | `npm run test:property`                                                           | No TLA/TLC tooling. The run-state property suite checks every status pair exhaustively, which is the same invariant a model checker would assert. |
| 12  | Static analysis      | run          | `npm run typecheck`                                                               | Strict TypeScript across apps, packages, tests and root configs.                                                                                  |
| 13  | Lint tests           | run          | `npm run lint`                                                                    | ESLint 9 flat config: JS/TS recommended, React hooks/refresh for the web app.                                                                     |
| 13  | Formatting           | run          | `npm run format:check`                                                            | Prettier check (`.prettierrc.json`); the repository was normalized once when the gate was introduced.                                             |
| 14  | Coverage tests       | run          | `npm run test:coverage`                                                           | v8 coverage over all server-side production files; thresholds 80% statements/lines overall and 90% for `run-policy.ts`/`run-state.ts`.            |
| 15  | Performance tests    | run          | `npm run test:performance`                                                        | Documented 30-user read-only scenario: 30 connections, 10 s per endpoint, 3 s warm-up; p95 < 300 ms and error rate < 1%.                          |
| 16  | Benchmark tests      | skip         | `npm run test:performance`                                                        | No micro-benchmark baseline exists; the end-to-end read-only scenario is the enforced performance gate.                                           |
| 17  | Usability tests      | run (script) | `docs/usability-review.md`                                                        | Moderated think-aloud script with tasks T1–T8 and Nielsen ratings.                                                                                |
| 18  | UI/UX tests          | run          | `npm run test:ui`                                                                 | Chromium desktop + Pixel 7: full login-to-merge workflow, keyboard skip link, responsive layout.                                                  |
| 18  | Accessibility tests  | run          | `npm run test:a11y`                                                               | axe WCAG 2 A/AA and 2.1 A/AA on login, projects, project and awaiting-approval run pages.                                                         |
| 19  | Penetration tests    | run          | `npm run test:security`                                                           | Unauthenticated and IDOR matrices, session/logging hygiene, merge authorization, CSRF and login rate limiting.                                    |
| 20  | Threat modeling      | run          | `THREAT_MODEL.md`; Design `securityReview`; `git diff --check`; secret inspection | Every threat links to a test or an accepted residual risk (`RR-1`…`RR-6`).                                                                        |
| 21  | Dependency audit     | run          | `npm run audit`                                                                   | `npm audit --audit-level=high`; a high/critical advisory fails CI. Moderate advisories without a non-breaking fix are accepted in `RR-4`.         |

Intentionally skipped types and their replacement evidence:

- **Formal verification (#11)**: replaced by `tests/property/run-state.spec.ts`, which checks every status pair against the declared transition set and asserts terminal states never leave. No model-checking tool is available in this repository.
- **Benchmark (#16)**: replaced by the end-to-end performance scenario, which measures the real deployed read path (HTTP + session + PostgreSQL) instead of micro-benchmarks.

Real-artifact evidence (all commands run in the documented environment; the Compose stack was running for #5, #7, #15, #17 and #18):

- `npm run typecheck` passes.
- `npm run lint` passes (0 errors, 3 warnings: the React hooks rule flags data loading in effects).
- `npm run format:check` passes.
- `npm run test:unit` passes: 9 files, 61 tests, 6.91 s reported by Vitest (5.6 s wall clock for the Vitest invocation) against the 10 s limit.
- `npx vitest run tests/domain/run-policy.spec.ts` passes: 13 tests.
- `npm run test:contract` passes: 5 files, 32 tests.
- `npm run test:fuzz` passes: 3 files, 6 tests.
- `npm run test:property` passes: 3 files, 13 tests.
- `npm run test:coverage` passes: 22 files, 133 tests; statements 87.44% (850/972), lines 91.37% (795/870), branches 75.59%, functions 90.20%; the per-file 90% thresholds for `run-policy.ts` (92.3% statements) and `run-state.ts` (100%) hold.
- `npm run test:mutation` passes: 99.15% mutation score (run-policy 100%, run-state 98.18%; 116 killed, 1 survived) against the 80% break threshold, in 47 s.
- `npm run audit` passes: no high or critical advisories (14 moderate ones remain, `RR-4`).
- `npm run test:smoke` passes against Compose within the 60 s limit.
- `npm run test:performance` passes: p95 upper bound 235 ms (p97.5 proxy, limit 300 ms), error rate 0.00% (limit 1%), 1135 req/s across `/health/ready`, `/api/auth/me` and `/api/projects`.
- `npm run test:acceptance` passes against Compose in 2.9 s: idempotent dispatch, gates `security`/`tests`, approved review, human approval, merge, audited transitions.
- `npm run test:ui` passes: 4 tests (Chromium desktop + Pixel 7) in 36.2 s.
- `npm run test:a11y` passes: 2 tests in 22.1 s. (One earlier run failed while the 30-connection load test was running concurrently; it passes when run serially, as in the CI deployment job.)
- CI artifacts: `coverage/` (lcov + summary), `reports/mutation/` (JSON + HTML), `reports/performance.json`, `reports/acceptance.json`, and Playwright traces/screenshots on failure.
- Deployment gaps found and fixed by the new gates: nginx opened a new upstream connection per proxied request and returned 502s (`connect() ... Address not available`) under the 30-user load, fixed with an upstream keepalive pool; the browser login retry used the non-waiting `isVisible()`, so it hung after a successful redirect when the login rate limit throttled the suite, fixed to wait for the projects heading and retry after the documented window.
- Pull request #18 (branch `issue-8-ci-quality-gates`): every job passes on the real PR, including the aggregate `ci-required` check, and the `coverage`, `mutation` and `deployment-reports` artifacts are published.

## Issue #9: Compose release validation with end-to-end acceptance evidence

Scope: the final release gate for the milestone. A fresh-host Compose runbook, end-to-end acceptance
evidence from the real API and a real browser (deterministic fake agent), consolidated
performance/usability/accessibility/security/threat-model results, `fa` argument verification without
model access, and an explicit separation of credentialed live-model testing. No live model call,
remote target or production credential is used.

| #   | Type                 | Status       | Command or artifact                                           | Reason                                                                                                                                                                 |
| --- | -------------------- | ------------ | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Unit tests           | run          | `npm run test:unit`                                           | Merge-policy regression plus all domain/unit invariants: 61 tests in 3.96 s (limit 10 s).                                                                              |
| 2   | Component tests      | run          | `npm run test:coverage`                                       | Real PostgreSQL testcontainer suites are part of the 22-file / 133-test coverage run.                                                                                  |
| 3   | Functional tests     | run          | `npm run test:coverage`                                       | Approval-to-merge/push and denial paths run against the real API and bare Git repository.                                                                              |
| 4   | Contract tests       | run          | `npm run test:contract`                                       | Real `fa` argv for `json` and `rpc` without model access, plus OpenAPI/DTO/`.orbit.yml` contracts: 32 tests.                                                           |
| 5   | Acceptance tests     | run          | `npm run test:acceptance`; `npm run verify:release`           | API flow and the new release evidence capture (health, events, gates, diff, pre-approval denial, approval, merge, final Git state).                                    |
| 6   | Regression tests     | run          | `npx vitest run tests/domain/run-policy.spec.ts`              | The fail-closed, human-approved merge policy; also mutation-tested.                                                                                                    |
| 7   | Smoke tests          | run          | `npm run test:smoke`                                          | Compose services healthy, `migrate` exited 0, readiness and web page within 60 s.                                                                                      |
| 8   | Fuzz tests           | run          | `npm run test:fuzz`                                           | JSONL/DTO/`.orbit.yml` invariants: 6 tests.                                                                                                                            |
| 9   | Property-based tests | run          | `npm run test:property`                                       | Chunk invariance, redaction and run-state properties: 13 tests.                                                                                                        |
| 10  | Mutation tests       | run          | `npm run test:mutation`                                       | 99.15% on the merge core (break threshold 80%).                                                                                                                        |
| 11  | Formal verification  | skip         | `npm run test:property`                                       | No TLA/TLC tooling; the property suite checks every status pair exhaustively.                                                                                          |
| 12  | Static analysis      | run          | `npm run typecheck`                                           | Strict TypeScript across apps, packages, tests and configs.                                                                                                            |
| 13  | Lint tests           | run          | `npm run lint`; `npm run format:check`                        | 0 ESLint errors (3 pre-existing React hook warnings); Prettier clean.                                                                                                  |
| 14  | Coverage tests       | run          | `npm run test:coverage`                                       | 87.44% statements / 91.37% lines; merge-core per-file thresholds pass.                                                                                                 |
| 15  | Performance tests    | run          | `npm run test:performance`                                    | 30 users, 10 s per endpoint: p95 upper bound 132 ms (limit 300 ms), error rate 0.00% (limit 1%).                                                                       |
| 16  | Benchmark tests      | skip         | `npm run test:performance`                                    | No micro-benchmark baseline; the end-to-end read path is the enforced performance gate.                                                                                |
| 17  | Usability tests      | run (script) | `docs/usability-review.md`                                    | Moderated T1–T8 script and Nielsen checklist; automated browser proxy passes, no participant session recorded (`RR-8`).                                                |
| 18  | UI/UX tests          | run          | `npm run test:ui`; `npm run test:a11y`                        | 4 Playwright tests (desktop + Pixel 7) and 2 axe tests pass; browser execution records are retained.                                                                   |
| 19  | Penetration tests    | run          | `npm run test:security`                                       | Authorization/IDOR matrix and merge authorization: 2 files / 10 tests.                                                                                                 |
| 20  | Threat modeling      | run          | `THREAT_MODEL.md`; Design `securityReview`; secret inspection | Every threat maps to a test or an accepted risk; release evidence adds artifact-level proof for T12/T13/T15 and T20. `RR-7` separates credentialed live-model testing. |
| 21  | Dependency audit     | run          | `npm run audit`                                               | No high/critical advisory; 14 moderate remain (`RR-4`).                                                                                                                |

Contract-first check: `node scripts/release-evidence.mjs`, `grep browser-execution tests/ui/workflow.spec.ts`
and `ls docs/release-runbook.md docs/release-evidence.md` all failed before implementation
(`Cannot find module`, 0 matches, missing files).

Real-artifact evidence (Compose stack at http://127.0.0.1:8080, deterministic fake agent; full detail in
`docs/release-evidence.md`):

- `npm run test:smoke` passes: postgres/api/worker/web healthy, `migrate` exited 0, `GET /health/ready` → HTTP 200 `{"status":"ready","database":"connected"}`.
- `npm run test:acceptance` passes: run `7b706b27-885c-4ccc-8c0f-f72131d92858`, approved commit `16367b7b5432af0049a25e92d83df021a9f1bb85`, merged commit `a5643b0ab7b9b56bf915ad1e1d57e34b4e73f661`.
- `npm run test:performance` passes: p95 upper bound 132 ms, error rate 0.00%, 2,090.9 req/s over 20,909 requests.
- `npm run test:ui` passes: 4 tests (Chromium desktop + Pixel 7) in 1.8 min; `reports/browser-execution.json` retains each project's run id, gates, review, approved/merged commits, diff SHA-256, events and transitions.
- `npm run test:a11y` passes: 2 tests in 22.7 s.
- `npm run verify:release` passes: health 200, 10 ordered events before approval, gates `security`/`tests` passed, review approved, pre-approval merge → 409 `RUN_NOT_MERGEABLE` with the run unchanged, approval `ddb4757ab2fc7d39885752d9c72998b65e74a2a8`, merge `1b4c5672805994bdef3b11ad228c0f758de639ed`; the default branch head equals the merged commit, `merged^2` and the merge base equal the approved commit, and the merged diff SHA-256 equals the pre-approval diff.
- `npm run test:security` passes: 2 files / 10 tests.
- `npm run test:coverage` passes: 22 files / 133 tests, statements 87.44%, lines 91.37%.
- `npm run test:mutation` passes: 99.15% (116 killed, 1 survived).
- `npm run audit` passes: no high/critical advisories (14 moderate, `RR-4`).
- Known gaps: no live `fa` model run (`RR-7`) and no moderated usability session (`RR-8`) are recorded; both are listed as deferred follow-ups in `docs/release-evidence.md`.

## Issue #21: Electron desktop app with a self-contained local backend

Scope: a hardened Electron shell (`apps/desktop`) that supervises embedded PostgreSQL, the API and the worker, bootstraps first-run data under `userData`, serves the existing web UI from a loopback origin, and packages for Linux. No Docker or Compose is involved.

| #   | Type                 | Status      | Command or artifact                                            | Reason                                                                                                                                                                                                               |
| --- | -------------------- | ----------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Unit tests           | run         | `npm run test:desktop:unit`                                    | Process supervisor start/stop/crash/backoff/rollback, port selection and busy-port errors, settings bootstrap and permissions, runtime layout, UI server static/proxy/traversal behavior.                            |
| 2   | Component tests      | run (smoke) | `npm run test:desktop` / `npm run test:desktop:bundled`        | Real embedded PostgreSQL, migrations, API, worker and UI origin: login, project and story creation, then clean shutdown. No Docker.                                                                                  |
| 5   | Acceptance tests     | run (smoke) | `npm run test:desktop`                                         | The acceptance path (UI origin reachable, admin login, create project/story) without Docker or Compose.                                                                                                              |
| 6   | Regression tests     | run         | `npx vitest run tests/domain/run-policy.spec.ts`               | Merge remains fail closed with explicit human approval; unchanged by this issue.                                                                                                                                     |
| 9   | Property-based tests | skip        | `npm run test:property`                                        | No parser or run-state code changed.                                                                                                                                                                                 |
| 12  | Static analysis      | run         | `npm run typecheck`                                            | Strict TypeScript over the Electron main/preload, backend wiring and tests.                                                                                                                                          |
| 13  | Lint tests           | run         | `npm run lint`                                                 | Electron sources, tests and the bundled-output ignore list.                                                                                                                                                          |
| 15  | Performance tests    | skip        | none                                                           | Startup time has no agreed baseline; the supervisor waits on real health checks.                                                                                                                                     |
| 18  | UI/UX tests          | run         | `npm run test:ui`                                              | The renderer is the existing, already-tested web UI; the desktop origin serves the same assets.                                                                                                                      |
| 19  | Penetration tests    | run         | `npm run test:security`                                        | Existing API authorization matrix remains the authority; the desktop UI server adds traversal and method tests.                                                                                                      |
| 20  | Threat modeling      | run         | Design `securityReview`; `git diff --check`; secret inspection | contextIsolation/sandbox/no nodeIntegration, minimal preload bridge, denied navigation/window-open/permissions, loopback-only binds, 0600 settings, no secrets in IPC, process-group shutdown, path traversal guard. |

Contract-first check: `npm run test:desktop:unit` failed before implementation (`4 files failed: Cannot find module apps/desktop/src/...`) and passes after.

Real-artifact evidence:

- `npm run typecheck` passes.
- `npm run lint` passes (0 errors; pre-existing web warnings only).
- `npm run test:unit` passes unchanged: 9 files, 61 tests (the desktop specs live in `tests/desktop` so the documented 10 s unit limit is not affected).
- `npm run test:desktop:unit` passes: 4 files, 28 tests (ports, supervisor, bootstrap, UI server).
- `npm run test:desktop` passes: embedded PostgreSQL + migrations + API + worker + UI origin; admin login, project and story creation; clean shutdown.
- `npm run test:desktop:bundled` passes against the esbuild backend bundles used by the package.
- `npm run build -w @orbit/desktop` produces `dist/main.cjs`, `dist/preload.cjs`, `dist/backend/{api,worker,migrate}.mjs` and `dist/migrations/`.
- Packaged Electron run under xvfb is not automated in this checkout: the Electron npm binary download is an install script and this environment's npm policy blocks install scripts. The non-blocking CI `desktop` job runs `electron-builder --linux dir` where the binary is available.

## Issue #23: production-ready real `fa` agent runs

Scope: reconcile the real `fa` adapter with the live-model runbook. Provider credentials are forwarded only by explicit name to the `fa` child, model/provider/output mode and resource limits are configurable with safe defaults, `json`/`rpc` match the installed CLI, and provider/auth/quota failures converge on observable terminal runs. The fake agent and unauthenticated CI need no provider credentials. No paid model call is made by these checks.

| #   | Type                 | Status | Command or artifact                                           | Reason                                                                                                                                                                                             |
| --- | -------------------- | ------ | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Unit tests           | run    | `npm run test:unit`                                           | Credential allowlist, reserved credential names, fa-mode configuration, limit validation, failure classification and provider-record extraction.                                                   |
| 2   | Component tests      | run    | `npm run test:component`                                      | Real PostgreSQL: an unresolved auth failure ends the run as `FAILED` without retry; a quota failure retries and then reaches the attempt ceiling.                                                  |
| 3   | Functional tests     | run    | `npm run test:functional`                                     | Existing approval/merge and project behavior is unaffected by the worker changes.                                                                                                                  |
| 4   | Contract tests       | run    | `npm run test:contract`                                       | Installed `fa` version/help plus `json` and `rpc` output modes without a model call; adapter argv/stdin, credential boundary, preflight-before-spawn, malformed/post-terminal records and rlimits. |
| 5   | Acceptance tests     | skip   | `npm run test:acceptance`                                     | The live acceptance smoke needs provider credentials and an approved paid call; it is a release blocker (`RR-7`), not part of this run.                                                            |
| 6   | Regression tests     | run    | `npx vitest run tests/domain/run-policy.spec.ts`              | Merge remains fail closed with explicit human approval.                                                                                                                                            |
| 7   | Smoke tests          | skip   | `npm run test:smoke`                                          | No Compose service, port or health-check behavior changed; the worker environment is declarative only.                                                                                             |
| 8   | Fuzz tests           | run    | `npm run test:fuzz`                                           | The untrusted JSONL parser is unchanged but still guards the new terminal handling.                                                                                                                |
| 9   | Property-based tests | run    | `npm run test:property`                                       | Redaction and run-state properties still hold.                                                                                                                                                     |
| 10  | Mutation tests       | run    | `npm run test:mutation`                                       | The merge core is unchanged and stays above its break threshold.                                                                                                                                   |
| 11  | Formal verification  | skip   | `npm run test:property`                                       | No TLA/TLC tooling; run-state pairs remain exhaustively property-checked.                                                                                                                          |
| 12  | Static analysis      | run    | `npm run typecheck`                                           | Strict TypeScript across the new config, adapter, worker and tests.                                                                                                                                |
| 13  | Lint tests           | run    | `npm run lint`; `npm run format:check`                        | ESLint and Prettier over the changed sources and documentation.                                                                                                                                    |
| 14  | Coverage tests       | run    | `npm run test:coverage`                                       | New failure/credential branches are covered by the server-side suites.                                                                                                                             |
| 15  | Performance tests    | skip   | `npm run test:performance`                                    | No read-path or deployment change; limits are configuration only.                                                                                                                                  |
| 16  | Benchmark tests      | skip   | none                                                          | No benchmark baseline exists.                                                                                                                                                                      |
| 17  | Usability tests      | skip   | none                                                          | No user workflow changed.                                                                                                                                                                          |
| 18  | UI/UX tests          | skip   | none                                                          | No renderer change; credentials are explicitly kept out of the renderer.                                                                                                                           |
| 19  | Penetration tests    | run    | `npm run test:security`                                       | Credential values reach the `fa` child only, never gate children or event payloads; existing authorization matrix still passes.                                                                    |
| 20  | Threat modeling      | run    | `THREAT_MODEL.md`; Design `securityReview`; secret inspection | T8/T10 updated and T21 added for provider-failure convergence; `RR-7` records the live-run release blocker.                                                                                        |
| 21  | Dependency audit     | run    | `npm run audit`                                               | No new dependency was added; the high-severity gate still passes.                                                                                                                                  |

Intentionally skipped types and their replacement evidence:

- **Live acceptance (#5)**: requires provider credentials and explicit approval for a paid call. Until a separately recorded credentialed run exists, live `fa` success remains `RR-7`.
- **Smoke/performance/UI (#7, #15, #18)**: this change adds worker configuration and protocol handling only; no Compose topology, read path or renderer changed. Contract tests still execute the installed CLI's output modes without a model call.

Contract-first check: `npx vitest run tests/domain/agent-failure.spec.ts` failed before implementation (`8 failed`: `classifyAgentFailure` and `providerFailureFromRecords` were not exported by `@orbit/core`).

Real-artifact evidence (installed `fa` 0.4.0, no live model call, no provider credential used):

- `npm run typecheck` passes.
- `npm run lint` passes with 0 errors (3 pre-existing web warnings); `npm run format:check` passes.
- `npm run test:unit` passes: 10 files, 71 tests in 5.06 s (documented limit 10 s).
- `npm run test:contract` passes: 5 files, 35 tests, including the installed `fa` version, `json` empty-prompt session header and `rpc` EOF records, plus adapter argv/stdin, credential boundary, preflight-before-spawn, malformed/post-terminal and rlimit cases.
- `npm run test:component` passes against a real PostgreSQL testcontainer: 3 files, 24 tests (auth failure terminal at attempt 1; quota failure retried then terminal at the ceiling).
- `npm run test:functional` passes: 3 files, 8 tests.
- `npm run test:security` passes: 3 files, 11 tests (including the new credential-boundary/redaction test).
- `npm run test:fuzz` passes: 3 files, 6 tests. `npm run test:property` passes: 3 files, 13 tests.
- `npm run test:coverage` passes: 28 files, 178 tests; statements 87.85%, lines 91.6%, branches 78.11%, functions 89.09%.
- `npm run test:mutation` passes: 99.15% (116 killed, 1 survived) against the 80% break threshold.
- `npm run audit` reports no high/critical advisory; 14 moderate advisories remain (`RR-4`).
- Live acceptance smoke: not run. It needs provider credentials and an approved paid call, so live `fa` success remains the release blocker `RR-7`.

## Issue #24: backup, restore, upgrade and rollback operations

Scope: consistent PostgreSQL + managed-repository backups, verified restore into a fresh
database/directory, pre-upgrade backup and versioned migration compatibility, rollback through a
verified backup, disk-capacity preflight for backup/agent work, and operator runbooks with
RPO/RTO. No live model call, remote target or production credential is used.

| #   | Type                 | Status | Command or artifact                                           | Reason                                                                                                                                                                                                                                                |
| --- | -------------------- | ------ | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Unit tests           | run    | `npm run test:unit`                                           | Schema comparison (equal/older/newer), disk-capacity preflight, URL validation without echoing the URL, and manifest traversal/format rejection.                                                                                                      |
| 2   | Component tests      | run    | `npm run test:component`                                      | Real PostgreSQL 18.1 testcontainer + real bare Git repositories: full backup/restore drill with application reads and `git fsck`, interrupted backup, non-empty restore refusal, previous-schema upgrade and rollback, incompatible rollback refusal. |
| 3   | Functional tests     | run    | `npm run test:functional`                                     | Existing authenticated project/story and membership behavior is unchanged by the migration guard.                                                                                                                                                     |
| 4   | Contract tests       | run    | `npm run test:contract`                                       | The `fa` adapter, OpenAPI, DTO and `.orbit.yml` contracts are unchanged.                                                                                                                                                                              |
| 6   | Regression tests     | run    | `npx vitest run tests/domain/run-policy.spec.ts`              | Merge remains fail-closed with explicit human approval.                                                                                                                                                                                               |
| 9   | Property-based tests | run    | `npm run test:property`                                       | Existing run-state, JSONL and redaction properties still hold.                                                                                                                                                                                        |
| 12  | Static analysis      | run    | `npm run typecheck`                                           | Strict TypeScript over the operations module, CLI, worker preflight and tests.                                                                                                                                                                        |
| 13  | Lint / formatting    | run    | `npm run lint`; `npm run format:check`                        | 0 errors (3 pre-existing React hook warnings); Prettier clean.                                                                                                                                                                                        |
| 14  | Coverage tests       | run    | `npm run test:coverage`                                       | Overall thresholds still pass with the operations module included; the thin CLI entrypoint is excluded like `migrate.ts`.                                                                                                                             |
| 19  | Penetration tests    | run    | `npm run test:security`                                       | Authorization/IDOR and merge authorization are unchanged.                                                                                                                                                                                             |
| 20  | Threat modeling      | run    | `THREAT_MODEL.md`; Design `securityReview`; secret inspection | T22–T24 cover backup metadata leakage, interrupted overwrite and incompatible rollback; RR-9 records unencrypted backups.                                                                                                                             |

Real-artifact evidence:

- Drill environment: Docker 29.1.3, PostgreSQL 18.1 testcontainer (`postgres:18.1-alpine`),
  real bare Git repositories, Node.js v24.23.0. This is a local container drill, not a fresh
  physical host.
- `npm run test:unit` passes: 11 files, 76 tests.
- `npm run test:component` passes: 4 files, 31 tests (the operations drill is 5 tests; the worker disk-capacity preflight and the newer-schema startup refusal are covered too).
- `npm run test:functional` passes: 3 files, 8 tests.
- `npm run test:security` passes: 3 files, 11 tests.
- `npm run test:contract` passes: 5 files, 35 tests.
- `npm run test:coverage` passes: 30 files, 190 tests; statements 85.33%, lines 90.13% (the thin
  CLI entrypoint is excluded from coverage like `migrate.ts`).
- `npm run typecheck`, `npm run lint` (0 errors) and `npm run format:check` pass.
- Compose operator drill (fresh Compose project and volumes, `ops` profile, PostgreSQL 18.1, one
  managed repository): `db:backup`, `db:verify-backup`, then `db:restore --replace` succeeded;
  PostgreSQL still returned `1|1|1` for users/projects/stories and `git fsck --strict` plus the
  `main` head check passed on the restored repository.
- A fresh physical-host execution was not performed. The Compose drill above runs the documented
  operator commands on fresh containers and volumes; `docs/operations-runbook.md` contains the
  full fresh-host procedure.

## Issue #25: hardened production ingress and security test gaps

Scope: the supported HTTPS reverse-proxy profile, Secure cookie/proxy behavior, security headers,
localhost-safe bind defaults, account-aware brute-force controls, authenticated API/dispatch
ceilings, dedicated SQL-injection and stored-XSS regressions, dependency re-triage, and the
extended threat model. Public multi-tenant Internet exposure remains out of scope.

| #   | Type              | Status | Command or artifact                                                  | Reason                                                                                                                                             |
| --- | ----------------- | ------ | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Unit tests        | run    | `npm run test:unit`                                                  | Account/address throttle windows, bounded state, production config fail-closed rules and limit validation.                                         |
| 2   | Component tests   | run    | `npm run test:component`                                             | Existing API membership and run-queue behavior still pass with the new per-user pre-handler.                                                       |
| 3   | Functional tests  | run    | `npm run test:functional`                                            | Login/session, project sharing and identifier-swap denial still pass.                                                                              |
| 4   | Contract tests    | run    | `npm run test:contract`                                              | Liveness still needs no database or credentials; DTO/OpenAPI/`fa` contracts unchanged.                                                             |
| 6   | Regression tests  | run    | `npx vitest run tests/domain/run-policy.spec.ts`                     | Merge remains fail-closed with explicit human approval.                                                                                            |
| 7   | Smoke tests       | run    | `npm run test:smoke`; `npm run verify:production-smoke`              | Localhost HTTP Compose smoke and the TLS ingress smoke (HSTS, CSP, Secure cookie, no plaintext publication).                                       |
| 12  | Static analysis   | run    | `npm run typecheck`                                                  | Strict TypeScript over the ingress config, throttle, proxy headers and tests.                                                                      |
| 13  | Lint / formatting | run    | `npm run lint`; `npm run format:check`                               | 0 errors (3 pre-existing React hook warnings); Prettier clean.                                                                                     |
| 14  | Coverage tests    | run    | `npm run test:coverage`                                              | 85.96% statements, 90.61% lines; merge-core per-file thresholds still pass.                                                                        |
| 15  | Performance tests | run    | `npm run test:performance`                                           | 30-user read-only scenario (30 connections, 10 s per endpoint, 3 s warm-up): p95 < 300 ms and error rate < 1%.                                     |
| 18  | UI/UX tests       | run    | `npx playwright test tests/ui/security.spec.ts`; `npm run test:a11y` | Stored project/story payloads stay inert on desktop and Pixel 7; axe pages still pass (full `npm run test:ui` workflow also run).                  |
| 19  | Penetration tests | run    | `npm run test:security`                                              | Authorization/IDOR, merge authorization, credential boundary, SQL injection, stored XSS, proxy trust and workload ceilings: 6 files / 21 tests.    |
| 20  | Threat modeling   | run    | `THREAT_MODEL.md`; Design `securityReview`; secret inspection        | T5/T16/T17/T18/T20 updated and T25–T28 added for ingress, proxy spoofing, TLS/header exposure and key handling; RR-1…RR-4 re-triaged, RR-10 added. |
| 21  | Dependency audit  | run    | `npm run audit`                                                      | No high/critical advisory; non-breaking `qs` update applied; 12 moderate dev-tool advisories remain (`RR-4`).                                      |

Not run for this issue: mutation (unchanged merge core).

The first CI run of this branch failed the deployment job's performance gate: the per-user
`ORBIT_AUTHENTICATED_RATE_LIMIT_MAX=600` bucket counted safe `GET` requests, so the 30-user read-only
scenario received `429` on 100% of `/api/auth/me` and `/api/projects` requests (45.69% overall error
rate). The bucket now counts only state-changing requests; run dispatch keeps its own stricter
bucket and login keeps the account/address throttle. Reads stay authenticated and authorized and are
bounded by server/pool capacity (see `THREAT_MODEL.md` T20 and `README.md`).

Real-artifact evidence (Docker 29.1.3, Compose v2.40.3, Node.js v24.23.0):

- `npm run test:unit` passes: 12 files, 81 tests.
- `npm run test:contract` passes: 5 files, 35 tests.
- `npm run test:component` passes: 4 files, 31 tests.
- `npm run test:functional` passes: 3 files, 8 tests.
- `npm run test:security` passes: 6 files, 21 tests.
- `npm run test:coverage` passes: 34 files, 205 tests; statements 85.96%, lines 90.61%, branches 76.55%, functions 84%.
- `npm run test:smoke` passes against the localhost HTTP Compose stack.
- `npm run verify:production-profile` passes: only `127.0.0.1:8443 -> web:8443` is published; API is production with Secure cookie, one proxy hop and an https origin; TLS files are read-only mounts.
- `npm run verify:production-smoke` passes: HTTPS readiness 200, HSTS/nosniff/CSP present, session cookie `Secure; HttpOnly; SameSite=Strict`, plain HTTP 8080 unpublished.
- `npx playwright test tests/ui/security.spec.ts` passes on chromium-desktop and chromium-mobile; `npm run test:a11y` passes 2 tests.
- `npm run test:performance` passes after the cost-class fix: p95 upper bound 107 ms (p97.5 proxy, limit 300 ms), error rate 0.00% (limit 1%), 2108.4 req/s; the same scenario failed before the fix with a 56.78% error rate (every `/api/auth/me` and `/api/projects` request was `429`).
- `npm run test:ui` passes 6 tests (workflow, security, a11y on desktop and mobile); `npm run test:smoke`, `npm run test:acceptance` and `npm run verify:release` also pass against the same Compose stack.
- `npm run audit` reports no high/critical advisory and 12 moderate dev-tool advisories (`RR-4`).

## Issue #26: verify and release the Electron desktop artifact

Scope: prove the real Electron window and the packaged AppImage/deb on Linux, including first-run and upgrade persistence, the full fake-agent workflow, renderer isolation, crash/restart recovery, port-conflict UX, artifact integrity/checksums and the installation runbook. No Docker or Compose is involved and no paid `fa` model call is made.

| #   | Type                 | Status | Command or artifact                                                              | Reason                                                                                                                                                                                                                                                    |
| --- | -------------------- | ------ | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Unit tests           | run    | `npm run test:desktop:unit`                                                      | Orphan reclamation policy (marker match, self/dead/unrelated PIDs, owner-running guard, postmaster.pid, unavailable probe), runtime-state permissions/corruption, packaged-contents inspection, SHA256SUMS, port override names, newer-settings guidance. |
| 2   | Component tests      | run    | `node scripts/desktop-smoke.mjs --bundled --recovery`                            | Real embedded PostgreSQL, migrations, API, worker and UI origin: full workflow, upgrade restart, SIGKILL holder then reclaim and recover.                                                                                                                 |
| 5   | Acceptance tests     | run    | AppImage/deb window smoke (`.github/workflows/ci.yml` `desktop` job)             | Packaged app under xvfb completes login -> project/story -> dispatch -> gates/review -> approval -> merge, then a second launch proves persistence.                                                                                                       |
| 6   | Regression tests     | run    | `npx vitest run tests/domain/run-policy.spec.ts`                                 | Merge stays fail closed with explicit human approval; unchanged by this issue.                                                                                                                                                                            |
| 9   | Property-based tests | skip   | `npm run test:property`                                                          | No parser or run-state code changed (asar parsing was removed when the app moved to an unpacked layout).                                                                                                                                                  |
| 10  | Mutation tests       | skip   | `npm run test:mutation`                                                          | Stryker mutates only the unchanged merge core (`run-policy.ts`, `run-state.ts`); no desktop module is in its mutate list.                                                                                                                                 |
| 12  | Static analysis      | run    | `npm run typecheck`                                                              | Strict TypeScript over the Electron main (now an ESM bundle), recovery/inspection modules and tests.                                                                                                                                                      |
| 13  | Lint tests           | run    | `npm run lint`                                                                   | 0 errors; the 3 existing web `set-state-in-effect` warnings remain.                                                                                                                                                                                       |
| 15  | Performance tests    | skip   | none                                                                             | No agreed startup-time baseline for the desktop app.                                                                                                                                                                                                      |
| 18  | UI/UX tests          | run    | `xvfb-run -a node scripts/desktop-window-smoke.mjs`                              | The live Electron renderer loads the loopback origin, renders the UI, exposes no Node globals and only the three-method bridge, and shows no settings secret.                                                                                             |
| 19  | Penetration tests    | run    | `npm run test:security`                                                          | 6 files / 21 tests pass; the agent credential boundary still forwards only named credentials (plus the non-secret Electron runtime variables).                                                                                                            |
| 20  | Threat modeling      | run    | Design `securityReview`; `node scripts/desktop-artifact.mjs`; `git diff --check` | Reclamation verifies `/proc` command lines before signalling; artifact inspection rejects settings, `.env`, keys, user data and monorepo sources; renderer isolation is checked live over CDP.                                                            |
| 21  | Dependency audit     | run    | `npm run audit`                                                                  | No high/critical advisory; 12 moderate dev-tool advisories (`RR-4`).                                                                                                                                                                                      |

Contract-first check: the new `tests/desktop/desktop-recovery.spec.ts` and `desktop-artifact.spec.ts` failed before implementation (`Cannot find module apps/desktop/src/recovery.ts|artifact.ts`) and the port/bootstrap assertions failed on the old messages; all pass after.

Real-artifact evidence (Linux x86_64, Node.js v24.23.0, Electron 45.8.2, xvfb; no physical desktop):

- `npm run test:desktop:unit` passes: 6 files / 43 tests.
- `npx vitest run tests/desktop tests/unit/isolation.spec.ts tests/security/agent-credentials.spec.ts` passes: 8 files / 50 tests.
- `npm run test:unit` passes: 12 files / 82 tests (6.94 s, within the documented 10 s limit for unit + domain).
- `npm run test:security` passes: 6 files / 21 tests.
- `node scripts/desktop-smoke.mjs --bundled --recovery` passes: fake-agent run approved and merged, upgrade restart preserved the project/story/merged run, a SIGKILLed holder left PostgreSQL + 2 child PIDs, and the next start reclaimed them with the database intact.
- `xvfb-run -a node scripts/desktop-window-smoke.mjs` passes for the dev Electron app and for the extracted AppImage `AppRun` and the deb payload (`ORBIT_DESKTOP_WINDOW_WORKFLOW=1`): window on the loopback origin, renderer isolation, full login-to-merge workflow (AppImage/deb), upgrade relaunch, and a graceful quit that leaves no PostgreSQL process.
- `npm run package -w @orbit/desktop` produces `Orbit-0.1.0-x86_64.AppImage` (149,710,056 bytes) and `Orbit-0.1.0-amd64.deb` (118,240,868 bytes).
- The Electron main bundle is ESM (`dist/main.mjs`): the real window check caught that the CJS bundle could not construct the ESM-only `embedded-postgres` default export (`import_embedded_postgres.default is not a constructor`). The app now ships unpacked (`asar: false`) because `embedded-postgres` resolves and executes native binaries through `import.meta.url`, and the backend bundle includes the deterministic fake agent; the packaged window run caught both.
- `node scripts/desktop-artifact.mjs` passes: 1135 app files and 11 resource files inspected in the unpacked app and in the extracted AppImage; the deb lists 1345 entries with `resources/app/dist/main.mjs`, backend bundles and web assets; `SHA256SUMS` written (`31e226ee…` AppImage, `460cf962…` deb).
- `npm run typecheck`, `npm run lint` (0 errors) and `npm run format:check` pass.
- `npm run audit` reports no high/critical advisory and 12 moderate dev-tool advisories (`RR-4`).

Known gaps: no physical clean-VM/graphical-desktop session (the window checks ran under xvfb in a VM); no live `fa` model call (`RR-7`, needs credentials and explicit approval); AppImage/deb archive bytes are not guaranteed identical between builds (timestamps), so each build publishes its own checksums while the inspected contents are deterministic.

## Issue #27: production observability, support and incident response

Scope: structured operational logs, queue/worker/run/database/disk signals, a redacted support bundle, SLO/alert/capacity/retention guidance, and incident ownership/recovery documentation for the controlled self-hosted beta. Detailed signals stay on the operator CLI and the internal worker health port; the public `/health/live` and `/health/ready` responses remain minimal. No external SaaS dependency and no live `fa` model call are used.

| #   | Type                 | Status | Command or artifact                                            | Reason                                                                                                                                                                                                                          |
| --- | -------------------- | ------ | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Unit tests           | run    | `npm run test:unit`                                            | Queue age/expired lease/retry/exhaustion/failure-category summaries, alert thresholds, JSON log redaction, credential-value discovery and support-bundle exclusion rules.                                                       |
| 2   | Component tests      | run    | `npx vitest run tests/component/observability.spec.ts`         | Real PostgreSQL: database loss and recovery, worker lease loss then reap and reclaim, provider failure then recovery, low-disk simulation, and a real owner-only support bundle with no credentials or story content.           |
| 3   | Functional tests     | run    | `npm run test:coverage` (includes `tests/functional`)          | Existing authenticated project/story/approval behavior still passes with the extended store and API log redaction.                                                                                                              |
| 4   | Contract tests       | run    | `npm run test:contract`                                        | Health/liveness contract and DTO/OpenAPI checks still pass; no endpoint shape changed.                                                                                                                                          |
| 6   | Regression tests     | run    | `npx vitest run tests/domain/run-policy.spec.ts`               | Merge stays fail closed with explicit human approval; unchanged.                                                                                                                                                                |
| 7   | Smoke tests          | run    | `npm run test:smoke`                                           | The Compose stack still starts with the new log-rotation anchor and the `ops` profile additions; API/worker/web readiness and web page are checked.                                                                             |
| 8   | Fuzz tests           | run    | `npm run test:fuzz`                                            | No parser was weakened; existing JSONL/DTO/config fuzz corpora still pass.                                                                                                                                                      |
| 9   | Property-based tests | run    | `npm run test:property`                                        | Redaction idempotence/shape preservation and run-state properties still hold.                                                                                                                                                   |
| 10  | Mutation tests       | run    | `npm run test:mutation`                                        | Merge-core mutation score 99.15%, above the 80% break threshold.                                                                                                                                                                |
| 12  | Static analysis      | run    | `npm run typecheck`                                            | Strict TypeScript over core observability, database collection, operator CLI, worker logging and tests.                                                                                                                         |
| 13  | Lint / formatting    | run    | `npm run lint`; `npm run format:check`                         | 0 errors (the 3 pre-existing web React hook warnings remain); Prettier clean.                                                                                                                                                   |
| 14  | Coverage tests       | run    | `npm run test:coverage`                                        | 38 files / 232 tests; 85.97% statements, 90.04% lines, thresholds pass.                                                                                                                                                         |
| 18  | UI/UX tests          | skip   | none                                                           | No web UI or user-visible workflow changed.                                                                                                                                                                                     |
| 19  | Penetration tests    | run    | `npm run test:coverage` (includes `tests/security`)            | Authorization/IDOR, merge authorization, credential boundary, SQL injection, XSS and ingress trust matrices still pass; no new public endpoint was added.                                                                       |
| 20  | Threat modeling      | run    | Design `securityReview`; `git diff --check`; secret inspection | Support bundle is allowlist-only, redacted, strips connection strings and excludes repository content/sessions/credentials; files are 0600 in a 0700 directory; ops container keeps no-new-privileges and dropped capabilities. |
| 21  | Dependency audit     | run    | `npm run audit`                                                | No high/critical advisory; the same 12 moderate dev-tool advisories remain (`RR-4`).                                                                                                                                            |

Contract-first check: `npx vitest run tests/unit/observability.spec.ts` failed before implementation (`Cannot find module packages/core/src/observability`); it passes after.

Real-artifact evidence:

- `npm run test:unit` passes: 13 files / 89 tests (6.39 s).
- `npm run test:contract` passes: 5 files / 35 tests.
- `npm run test:fuzz` passes: 3 files / 6 tests; `npm run test:property` passes: 3 files / 13 tests.
- `npm run test:coverage` passes against real PostgreSQL testcontainers: 38 files / 232 tests; statements 85.97%, lines 90.04%, branches 76.38%, functions 83.14%.
- `npx vitest run tests/component/observability.spec.ts` passes: 5 failure-injection/recovery/redaction tests.
- `npm run test:mutation` passes: 99.15% mutation score (116 killed, 1 survived) with the 80% break threshold.
- `npm run typecheck`, `npm run lint` (0 errors; 3 pre-existing warnings) and `npm run format:check` pass.
- `npm run audit` reports no high/critical advisory and 12 moderate dev-tool advisories (`RR-4`).
- `docker compose config` validates the new `x-logging` rotation anchor and `ops` support volume.
- `docker compose up -d --build` followed by `npm run test:smoke` passes: postgres/api/worker/web healthy, `migrate` exited 0, readiness 200 `{"status":"ready","database":"connected"}`, web 200.
- `npm run test:acceptance`, `npm run verify:release` and `npm run test:performance` pass against the rebuilt Compose stack: dispatch-to-merge flow, 10 ordered events, exact diff match, and p95 upper bound 125 ms with 0.00% errors (1962 req/s).
- `npm run verify` completes every gate (typecheck, lint, format, unit, contract, fuzz, property, coverage, mutation, audit); `npm run audit` exits 0.
- Operator CLI walkthrough against a fresh PostgreSQL 18.1 container: `ops:status` reported `database.reachable=true`, `schema.compatibility=compatible`, empty queue and `alerts=[]`; `ops:alerts` exited 0 with no alerts; `ops:support-bundle` wrote a `0600` JSON file in a `0700` directory and a scan for the database password/URL found no secrets.

## Issue #28: release candidate and fresh-host installation validation

Scope: semantic release versioning, changelog and reproducible notes, immutable image/artifact references, checksums and provenance, artifact-only fresh-host installation, and consolidated SLO/security/backup-restore/upgrade/accessibility evidence. No live `fa` model call, no signing credential and no stable release.

| #   | Type              | Status | Command or artifact                                                  | Reason                                                                                                                                                                                          |
| --- | ----------------- | ------ | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Unit tests        | run    | `npm run test:unit`                                                  | 14 files / 114 tests, including 25 release tests: semver resolution, conventional commits, changelog grouping/order, manifest validation, checksum diffing and deterministic notes.             |
| 2   | Component tests   | run    | `npm run release:drill -- --restore`                                 | Real Compose deployment from the release archive in a clean host directory with isolated containers/volumes; acceptance, backup/verify and restore.                                             |
| 4   | Contract tests    | run    | `npm run test:contract`; `tests/unit/release.spec.ts`                | Existing `fa`/OpenAPI/DTO contracts (5 files / 35 tests) plus the manifest/checksums/notes contract in the release suite.                                                                       |
| 5   | Acceptance tests  | run    | `npm run release:drill`; `npm run test:acceptance`                   | Artifact install: dispatch → gates/review → human approval → merge, with the pre-approval merge denied (409).                                                                                   |
| 7   | Smoke tests       | run    | `npm run release:drill` (health/web step)                            | Readiness `{"status":"ready","database":"connected"}` and web HTTP 200 on the artifact deployment.                                                                                              |
| 10  | Mutation tests    | run    | `npm run test:mutation`                                              | 99.15% (116 killed, 1 survived) against the unchanged merge core and the 80% threshold.                                                                                                         |
| 12  | Static analysis   | run    | `npm run typecheck`                                                  | Strict TypeScript over the release module, tests and scripts.                                                                                                                                   |
| 13  | Lint / formatting | run    | `npm run lint`; `npm run format:check`                               | 0 errors (3 pre-existing React hook warnings); Prettier clean, including the generated changelog.                                                                                               |
| 14  | Coverage tests    | run    | `npm run test:coverage`                                              | 86.14% statements / 90.28% lines overall; `release.ts` 87.96% / 93.25%; thresholds pass.                                                                                                        |
| 15  | Performance tests | run    | `npm run test:performance`                                           | On the artifact deployment: p95 upper bound 196 ms (limit 300), 0.00% errors (limit 1%), 1604 req/s.                                                                                            |
| 18  | UI/UX tests       | run    | `npm run test:ui`; `npm run test:a11y`                               | 6 Playwright tests (Chromium desktop + Pixel 7) and 2 axe tests against the artifact deployment.                                                                                                |
| 19  | Penetration tests | run    | `npm run test:security`                                              | 6 files / 21 tests: authorization/IDOR, merge authorization, credential boundary, SQL injection, stored XSS, proxy trust and ceilings.                                                          |
| 20  | Threat modeling   | run    | Design `securityReview`; `npm run release:verify`; secret inspection | Artifact names/hashes/tags validated before use; no secret in the bundle, manifest, notes or drill report; drill `.env` is 0600 and deleted; publish job is the only writer and is tag-guarded. |
| 21  | Dependency audit  | run    | `npm run audit`                                                      | 0 high/critical; 12 moderate dev-tool advisories remain (`RR-4`).                                                                                                                               |

Contract-first check: `npx vitest run tests/unit/release.spec.ts` failed before implementation (`Cannot find module packages/core/src/release`) and passes after (25 tests).

Real-artifact evidence (candidate `0.1.0-rc.2`, source `5cabf1f`, full detail in `docs/release-candidate.md`):

- `npm run verify` passes every gate (typecheck, lint, format, unit, contract, fuzz, property, coverage, mutation, audit).
- `npm run release:images` builds `orbit-app`, `orbit-ops`, `orbit-web` and pins `postgres:18.1-alpine`; `compose.release.yaml` is validated for 6 services with `pull_policy: never`.
- `npm run release:manifest` and `npm run release:verify` pass: 7 artifacts match `SHA256SUMS` and `MANIFEST.json` at provenance `5cabf1f`.
- `npm run release:drill -- --restore` passes in 69 s: clean host directory, checksums, provenance, pinned image ids, `up --no-build`, readiness, acceptance run `e2149107-b5a0-4988-b611-340bf421c92e` (merged `c8533442…`), verified backup with 0 alerts, and a restore that keeps the project. This is a same-host clean-directory drill with isolated containers, not a fresh physical host.
- Desktop: `npm run package -w @orbit/desktop` + `node scripts/desktop-artifact.mjs` pass (1135 app files, 11 resource files, deb 1345 entries, no secrets/sources/user data); the extracted AppImage passes the full window workflow under `xvfb` (login → merge, renderer isolation, upgrade/restart, graceful quit).
- Not run: live `fa` acceptance (credentials + approved paid call, `RR-7`), a physical fresh host/desktop, and a two-version rollback (no prior release exists).

## Issue #35: Ant Design CSS-in-JS CSP regression (PR #37)

Scope: the Ant Design 6 redesign must actually render its runtime CSS through both nginx profiles and the Electron loopback origin. A CSP that blocks inline styles leaves the DOM and behavior intact, so the existing functional and axe suites still passed while the page fell back to native controls.

| #   | Type              | Status | Command or artifact                                                   | Reason                                                                                                                                                                                                                                         |
| --- | ----------------- | ------ | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Unit tests        | run    | `npx vitest run tests/unit/web-csp.spec.ts`                           | Both nginx CSPs stay identical: scripts remain `'self'` (no inline/eval), styles allow inline for Ant Design, and object/base/frame/form directives stay locked down.                                                                          |
| 6   | Regression tests  | run    | `npx playwright test tests/ui/styling.spec.ts`                        | Computed styles of real Ant components (font, primary button color/radius/height, card padding, input height/radius) plus zero browser CSP console errors on Chromium desktop and Pixel 7.                                                     |
| 7   | Smoke tests       | run    | `npm run verify:production-smoke`                                     | HTTPS ingress serves the CSP, then a real Chromium page logs in over TLS with Ant Design styles applied and no CSP violations.                                                                                                                 |
| 12  | Static analysis   | run    | `npm run typecheck`; `npm run build`                                  | Strict TypeScript over the theme, test helper and specs; the Vite production build succeeds.                                                                                                                                                   |
| 13  | Lint / formatting | run    | `npm run lint`; `npm run format:check`; `npx antd lint --format json` | ESLint and Prettier clean; the Ant Design CLI reports 0 issues (0 deprecated, 0 a11y, 0 usage, 0 performance).                                                                                                                                 |
| 18  | UI/UX tests       | run    | `npm run test:ui`; `npm run test:a11y`; `npm run test:desktop:window` | 8 Playwright tests pass (2 opt-in screenshot tests skipped) and 2 axe tests pass on desktop and Pixel 7 after fixing status-tag and secondary-text contrast; the real Electron renderer also shows styled Ant components with no Node globals. |
| 19  | Penetration tests | run    | `npx playwright test tests/ui/security.spec.ts` (part of `test:ui`)   | Stored XSS payloads stay inert with the style-only CSP relaxation in place.                                                                                                                                                                    |
| 20  | Threat modeling   | run    | Design `securityReview`; `git diff --check`; secret inspection        | `script-src` stays `'self'`; only `style-src` gains `'unsafe-inline'` because a nonce cannot authorize style attributes. Accepted as `RR-11` in `THREAT_MODEL.md`; no secret or credential was added.                                          |

Contract-first check: `npx playwright test tests/ui/styling.spec.ts --project=chromium-desktop` failed before the CSP fix with `login: Ant Design root font family` expected `/system-ui/`, received `"Times New Roman"`; it passes after.

Real-artifact evidence:

- `npm run test:ui` passes: 8 passed, 2 skipped (the opt-in screenshot capture) across Chromium desktop and Pixel 7.
- `npm run test:a11y` passes: 2 tests, desktop and mobile.
- `npm run verify:production-smoke` passes over the HTTPS profile: CSP present, Ant Design styles applied on login and projects, no CSP violations, Secure/HttpOnly/SameSite=Strict cookie, plain HTTP unpublished.
- `npm run verify:production-profile` passes: TLS ingress only, API production profile, read-only certificate/key/nginx mounts.
- `npm run test:desktop:window` passes: the live Electron renderer shows styled Ant Design components, renderer isolation, upgrade relaunch and graceful quit.
- `ORBIT_CAPTURE_SCREENSHOTS=1 npx playwright test tests/ui/screenshots.spec.ts` regenerates `reports/ui-redesign/after/{desktop,mobile}-*.png` (reports/ is gitignored); login, projects (mobile), run awaiting approval (desktop and mobile) and approved-confirm were visually confirmed as Ant Design styled.

## Issue #38: refresh the release candidate with the Ant Design UI

Scope: cut `0.1.0-rc.3` after the merged Ant Design redesign (#35) and its CSP fix, rebuild every
Compose and desktop artifact from that revision, refresh the manifest/checksums/notes/candidate
document, and re-run artifact-based acceptance. No live `fa` model call, no signing credential, no
stable release and no go-live claim.

| #   | Type              | Status | Command or artifact                                                   | Reason                                                                                                                                                                                                                                                       |
| --- | ----------------- | ------ | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Unit tests        | run    | `npm run test:unit`                                                   | 14 files / 114 tests, including the release semver/manifest/checksum suite unchanged by the UI redesign.                                                                                                                                                     |
| 2   | Component tests   | run    | `npm run release:drill -- --restore`                                  | Real Compose deployment from the refreshed release archive in a clean host directory with isolated containers/volumes; acceptance, backup/verify and restore.                                                                                                |
| 4   | Contract tests    | run    | `npm run test:contract`; `tests/unit/release.spec.ts`                 | Existing `fa`/OpenAPI/DTO contracts (5 files / 35 tests) plus the manifest/checksums/notes contract.                                                                                                                                                         |
| 5   | Acceptance tests  | run    | `npm run test:acceptance`; `npm run release:drill`                    | Artifact deployment: dispatch → gates/review → human approval → merge, with the pre-approval merge denied (409).                                                                                                                                             |
| 7   | Smoke tests       | run    | `npm run test:smoke`; `npm run verify:production-smoke`               | Localhost HTTP Compose smoke and the TLS ingress smoke (HSTS, CSP, Secure cookie, plaintext unpublished, styled Ant Design in Chromium).                                                                                                                     |
| 10  | Mutation tests    | run    | `npm run test:mutation`                                               | 99.15% (116 killed, 1 survived) against the unchanged merge core and the 80% threshold.                                                                                                                                                                      |
| 12  | Static analysis   | run    | `npm run typecheck`                                                   | Strict TypeScript over the release module, tests and scripts.                                                                                                                                                                                                |
| 13  | Lint / formatting | run    | `npm run lint`; `npm run format:check`                                | 0 errors (3 pre-existing React hook warnings); Prettier clean, including the generated changelog and candidate document.                                                                                                                                     |
| 14  | Coverage tests    | run    | `npm run test:coverage`                                               | 86.14% statements / 90.28% lines / 76.12% branches / 83.66% functions; thresholds pass.                                                                                                                                                                      |
| 15  | Performance tests | run    | `npm run test:performance`                                            | On the artifact deployment: p95 upper bound 159 ms (limit 300), 0.00% errors (limit 1%), 1660 req/s.                                                                                                                                                         |
| 18  | UI/UX tests       | run    | `npm run test:ui`; `npm run test:a11y`; `npm run test:desktop:window` | 8 Playwright tests (2 opt-in screenshot tests skipped) and 2 axe tests on Chromium desktop + Pixel 7, including computed-style/CSP checks; the packaged AppImage passes the full window workflow, isolation, upgrade/restart and graceful quit under `xvfb`. |
| 19  | Penetration tests | run    | `npm run test:security`; `tests/ui/security.spec.ts` (in `test:ui`)   | 6 files / 21 tests plus the stored-XSS browser regression against the styled UI.                                                                                                                                                                             |
| 20  | Threat modeling   | run    | Design `securityReview`; `npm run release:verify`; secret inspection  | Artifact names/hashes/tags validated before use; no secret in the bundle, manifest, notes or drill report; drill `.env` is 0600 and deleted; no signature is claimed without a signing key.                                                                  |
| 21  | Dependency audit  | run    | `npm run audit`                                                       | 0 high/critical; 12 moderate dev-tool advisories remain (`RR-4`).                                                                                                                                                                                            |

Contract-first check: `node -e "..."` asserting the candidate version failed before the release
bump (`FAIL expected candidate 0.1.0-rc.3, found 0.1.0-rc.2`) and passes after.

Real-artifact evidence (candidate `0.1.0-rc.3`, full detail in `docs/release-candidate.md`):

- `npm run verify` passes every gate (typecheck, lint, format, unit, contract, fuzz, property, coverage, mutation, audit).
- `npm run release:images` builds `orbit-app:0.1.0-rc.3`, `orbit-ops:0.1.0-rc.3`, `orbit-web:0.1.0-rc.3` and pins `postgres:18.1-alpine`; `compose.release.yaml` is validated for 6 services with `pull_policy: never`.
- `npm run release:manifest` and `npm run release:verify` pass: 7 artifacts match `SHA256SUMS` and `MANIFEST.json` at the final HEAD provenance.
- `npm run release:drill -- --restore` passes in 85 s: clean host directory, checksums, provenance, pinned image ids, `up --no-build`, readiness, acceptance run `316826b2-…` (pre-approval merge 409, merged `a7ee28a7…`), verified backup with 0 alerts, and a restore that keeps the project. This is a same-host clean-directory drill with isolated containers, not a fresh physical host.
- Desktop: `npm run package:desktop` + `node scripts/desktop-artifact.mjs` pass (1135 app files, 11 resource files, deb 1345 entries, no secrets/sources/user data); the extracted AppImage passes the full window workflow under `xvfb` with two launches.
- `npm run verify:production-smoke` passes over the HTTPS profile: readiness 200 through TLS, HSTS/nosniff/CSP, Secure/HttpOnly/SameSite=Strict cookie, no plaintext publication, and Ant Design computed styles with no CSP violations.
- Not run: live `fa` acceptance (credentials + approved paid call, `RR-7`), a physical fresh host/desktop, artifact signing (no key), and a two-version rollback (no prior release exists).

## Issue #43: bundle the pinned `fa` CLI in the release worker image

Scope: the packaged release worker must execute the supported `fa` CLI and `FaAdapter`
preflight without an operator-provided binary, while keeping release images immutable, the
credential/workspace isolation unchanged and the fake agent the default. Decision: install the
public MIT-licensed `@uranium89/fa` CLI at an exact pin (`0.4.0`) in a dedicated `worker` Docker
stage; the API and migration services keep using the `fa`-free `app` stage, so no host bind mount,
derived image or undocumented `PATH` entry is needed.

| #   | Type              | Status | Command or artifact                                   | Reason                                                                                                                                                                                                                                                                                                                                |
| --- | ----------------- | ------ | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Unit tests        | run    | `npm run test:unit`                                   | 15 files / 117 tests pass.                                                                                                                                                                                                                                                                                                            |
| 2   | Component tests   | run    | `npm run test:component`                              | 5 files / 36 tests against real PostgreSQL; no worker behavior changed.                                                                                                                                                                                                                                                               |
| 4   | Contract tests    | run    | `npm run test:contract`                               | 5 files / 36 tests, including a new preflight test for `FA_EXECUTABLE_NOT_FOUND`, `FA_MODEL_MISSING`, `FA_CREDENTIALS_UNCONFIGURED` and `FA_CREDENTIAL_MISSING` that also asserts no credential value appears in an error.                                                                                                            |
| 5   | Acceptance tests  | run    | `npm run test:acceptance` on the release overlay      | Packaged Compose deployment: dispatch, gates/review, pre-approval merge denial, human approval and merge passed (run `f789a180-…`, merged `bf290c7d…`).                                                                                                                                                                               |
| 5b  | Acceptance (live) | run    | `npm run test:acceptance:live` on the release overlay | Packaged Compose deployment with the bundled worker `fa` 0.4.0: `opencode-go/subq-savant-1.4-free`, run `625f3cdf-…`, 45.3 s. Gates `security`+`tests` passed, review approved, pre-approval merge 409, human approval, merged `5814090…`, 6 transitions. Distinct from the earlier source-stack runs in `docs/go-live-rehearsal.md`. |
| 7   | Smoke tests       | run    | `npm run test:smoke` on the release overlay           | postgres/api/worker/web healthy, migrate exited 0, readiness 200, web 200, and the worker `fa` preflight passed 7/7 checks.                                                                                                                                                                                                           |
| 10  | Mutation tests    | run    | `npm run test:mutation`                               | 99.15% (116 killed, 1 survived); the mutated core files are unchanged.                                                                                                                                                                                                                                                                |
| 12  | Static analysis   | run    | `npm run typecheck`                                   | Strict TypeScript passes.                                                                                                                                                                                                                                                                                                             |
| 13  | Lint / formatting | run    | `npm run lint`; `npm run format:check`                | ESLint and Prettier pass (3 pre-existing React hook warnings remain).                                                                                                                                                                                                                                                                 |
| 14  | Coverage tests    | run    | `npm run test:coverage`                               | 86.33% statements / 90.46% lines / 76.46% branches / 83.66% functions; thresholds pass.                                                                                                                                                                                                                                               |
| 19  | Penetration tests | run    | `npm run test:security`                               | 6 files / 21 tests pass (credential forwarding, merge authorization, ingress, injection and XSS boundaries).                                                                                                                                                                                                                          |
| 20  | Threat modeling   | run    | Design `securityReview`; secret inspection            | Exact npm pin and MIT license; no credential at build time; worker stays unprivileged with `cap_drop: ALL`, `no-new-privileges`, no Docker socket and no host HOME/auth mount; the preflight prints names only.                                                                                                                       |
| 21  | Dependency audit  | run    | `npm run audit`                                       | 0 high/critical; the 12 moderate dev-tool advisories are pre-existing (`RR-4`).                                                                                                                                                                                                                                                       |

Real-artifact evidence:

- `npm run release:images` builds `orbit-app:0.1.0-rc.3` (290 MB, `command -v fa` → `NO_FA`) and
  `orbit-worker:0.1.0-rc.3` (424 MB, `fa --version` → `0.4.0`); it runs `scripts/fa-preflight.mjs`
  inside the worker image (7/7) and validates `compose.release.yaml` for 6 services with
  `pull_policy: never`.
- `npm run release:drill -- --staging /tmp/orbit-43-release` passes from the assembled bundle:
  checksums and manifest provenance, pinned image ids, `up --no-build`, worker `fa` preflight 7/7,
  acceptance run `b7cda06c-…` with a pre-approval merge denial and merge `65fbaa6a…`, and a verified
  backup with 0 alerts.
- The worker `fa` path is `/usr/local/bin/fa` on the default `PATH`; `ORBIT_FA_EXECUTABLE` can still
  override it. No `HOME`, auth file or Docker socket is mounted.
- Packaged live `fa` acceptance: **run** on the release overlay (Compose project `orbit-live-43`,
  port 18080) with the bundled worker `fa` 0.4.0, `ORBIT_AGENT_MODE=fa`,
  `opencode-go/subq-savant-1.4-free`, `ORBIT_FA_OUTPUT_MODE=json`,
  `ORBIT_FA_CREDENTIAL_ENV=OPENCODE_API_KEY` and `ORBIT_RUN_TIMEOUT_MS=300000`. Run
  `625f3cdf-044f-46ef-88b9-4b40685af2cd` passed in 45.3 s with 6 audited transitions ending
  `MERGED`, gates `security`+`tests` passed, independent review approved, pre-approval merge 409,
  human approval recorded, merged `581409045e1d…`, diff SHA-256 `d1378402…`. The redacted report is `reports/live-fa-acceptance-packaged.json` (gitignored). This
  is separate from the earlier source-stack runs in `docs/go-live-rehearsal.md`; no gate or
  isolation setting was weakened.
- The credential came from the operator's local `fa` OAuth store into the process environment of
  the Compose invocation only: never argv, never printed, never written to a tracked file, never
  mounted. The packaged worker received it by variable name and the agent child kept its
  workspace-local `HOME`/`TMPDIR`/`XDG`; the host auth file and `PI_CODING_AGENT_DIR` were not
  forwarded.

## Issue #44: story refinement guidance and gate errors for vague or scaffold-mismatched stories

Scope: the scaffold contract shown to the agent before it executes and to the user before dispatch,
actionable gate failures when a gate cannot read an expected artifact, a terminal no-op error with
an honest retry classification, and path/secret hygiene for those messages. Decision: keep gate
configuration authoritative from the reviewed base commit; explain it rather than weakening it.

| #   | Type                 | Status      | Command or artifact                                            | Reason                                                                                                                                                                                      |
| --- | -------------------- | ----------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Unit tests           | run         | `npm run test:unit`                                            | 16 files / 127 tests in 8.74 s: scaffold contract and prompt, gate explanation, no-op classification, path redaction.                                                                       |
| 2   | Component tests      | run         | `npx vitest run tests/component/worker-run.spec.ts`            | 8 tests against real PostgreSQL: a no-op run ends `FAILED` before gates/review without retry, and a docs-only story gets an explained security-gate failure with no host path in any event. |
| 3   | Functional tests     | run         | `npm run test:coverage`                                        | Existing project/story and approval/merge suites still pass in the 41-file coverage run.                                                                                                    |
| 4   | Contract tests       | run         | `npm run test:contract`                                        | 5 files / 36 tests: the `fa` adapter, DTOs, OpenAPI and `.orbit.yml` contract are unchanged and still pass.                                                                                 |
| 6   | Regression tests     | run         | `npx vitest run tests/domain/run-policy.spec.ts`               | Merge stays fail closed with explicit human approval; part of the unit run.                                                                                                                 |
| 8   | Fuzz tests           | run         | `npm run test:fuzz`                                            | 3 files / 6 tests pass; no parser change.                                                                                                                                                   |
| 9   | Property-based tests | run         | `npm run test:property`                                        | 3 files / 13 tests pass, including redaction idempotence.                                                                                                                                   |
| 10  | Mutation tests       | skip        | `npm run test:mutation`                                        | Stryker is scoped to `run-policy.ts`/`run-state.ts`, which are unchanged.                                                                                                                   |
| 12  | Static analysis      | run         | `npm run typecheck`                                            | Strict TypeScript passes across worker, web and core.                                                                                                                                       |
| 13  | Lint / formatting    | run         | `npm run lint`; `npm run format:check`                         | ESLint passes (3 pre-existing React hook warnings) and Prettier is clean.                                                                                                                   |
| 14  | Coverage tests       | run         | `npm run test:coverage`                                        | 41 files / 273 tests; 86.85% statements, 90.81% lines; thresholds pass. `scaffold.ts` 98.41% statements.                                                                                    |
| 18  | UI/UX tests          | run (build) | `npm run build -w @orbit/web`                                  | The project page shows the actual gates and refinement guidance before dispatch; verified by the production build and typecheck, not a browser session.                                     |
| 19  | Penetration tests    | run         | `npm run test:coverage` (security suites)                      | Existing authorization/credential boundaries pass, plus an assertion that `[WORKSPACE]` replaces the checkout path in agent event payloads.                                                 |
| 20  | Threat modeling      | run         | Design `securityReview`; `git diff --check`; secret inspection | Gate output and agent stderr are path-scrubbed and secret-redacted before persistence; gates still come from the reviewed base commit; the prompt carries no credentials.                   |

Contract-first check: `npx vitest run tests/domain/scaffold.spec.ts tests/domain/agent-failure.spec.ts tests/domain/redaction.spec.ts`
failed before implementation (`3 files failed`, `10 failed | 10 passed`: the scaffold helpers, the no-op category and `redactPaths`
did not exist) and passes after (3 files / 20 tests).

Real-artifact evidence:

- `npm run typecheck` passes.
- `npm run test:unit` passes: 16 files / 127 tests in 8.74 s.
- `npm run test:contract` passes: 5 files / 36 tests.
- `npm run test:fuzz` passes: 3 files / 6 tests; `npm run test:property` passes: 3 files / 13 tests.
- `npm run test:coverage` passes against real PostgreSQL testcontainers: 41 files / 273 tests; 86.85% statements, 77.26% branches, 84.36% functions, 90.81% lines.
- `npm run lint` passes (0 errors, 3 pre-existing React hook warnings); `npm run format:check` passes.
- `npm run build -w @orbit/web` passes.
- No live `fa` acceptance was rerun: this change is covered deterministically and no live success is claimed. The existing packaged live evidence remains the #43 record above.

## Issue #40: Ant Design admin dashboard shell

Scope: refine the merged Ant Design interface into an admin shell (desktop sidebar, mobile
navigation drawer, breadcrumb context, account menu) and organize project, run, gate, diff and
approval content into dashboard panels. Routes, API contracts, SSE, authorization and the
human-approval/merge policy are unchanged; no backend behavior was modified.

| #   | Type              | Status | Command or artifact                                                               | Reason                                                                                                                                                                                                 |
| --- | ----------------- | ------ | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Unit tests        | run    | `npm run test:unit`                                                               | 16 files / 127 tests pass; domain and store behavior is untouched.                                                                                                                                     |
| 4   | Contract tests    | run    | `npm run test:contract`                                                           | 5 files / 36 tests pass: no DTO, OpenAPI or `.orbit.yml` change.                                                                                                                                       |
| 6   | Regression tests  | run    | `npx playwright test tests/ui/workflow.spec.ts`                                   | Desktop and Pixel 7 both complete login → project/story → dispatch → live run → evidence → approval → merge, and the stored run record proves the merged commit follows the human approval.            |
| 7   | Smoke tests       | run    | `npm run verify:production-smoke`                                                 | HTTPS ingress smoke passes with the unchanged CSP, Secure/HttpOnly/SameSite=Strict cookie, unpublished plain HTTP and styled Ant Design components in Chromium.                                        |
| 12  | Static analysis   | run    | `npm run typecheck`; `npm run build -w @orbit/web`                                | Strict TypeScript and the Vite production build pass.                                                                                                                                                  |
| 13  | Lint / formatting | run    | `npm run lint`; `npm run format:check`; `antd lint apps/web/src --format json`    | ESLint and Prettier pass; the Ant Design CLI reports 0 issues (0 deprecated, 0 a11y, 0 usage, 0 performance).                                                                                          |
| 18  | UI/UX tests       | run    | `npx playwright test tests/ui/{dashboard,styling,a11y,workflow,security}.spec.ts` | 10 Playwright tests pass (5 specs × desktop + Pixel 7): shell/drawer focus return, computed styles/CSP, axe, full workflow and stored-XSS. The 2 opt-in screenshot tests were captured separately.     |
| 19  | Penetration tests | run    | `npm run test:security`; `tests/ui/security.spec.ts`                              | 6 files / 21 tests pass plus the browser stored-XSS regression on both viewports.                                                                                                                      |
| 20  | Threat modeling   | run    | Design `securityReview`; `git diff --check`; secret inspection                    | The change is renderer-only: no new API call, no credential, no CSP change (`script-src` stays `'self'`), and authorization/approval remain server-enforced. No secret or generated artifact is added. |

Real-artifact evidence:

- `npm run typecheck`, `npm run lint`, `npm run format:check` and `npm run build -w @orbit/web` pass.
- Browser: 10 Playwright tests pass across Chromium desktop and Pixel 7; axe reports no violations on login, projects, project and the run awaiting approval. No horizontal overflow on either viewport.
- Screenshots: `ORBIT_CAPTURE_SCREENSHOTS=1 npx playwright test tests/ui/screenshots.spec.ts` regenerated desktop/mobile login, projects, project, run awaiting approval, approved-confirm and the mobile navigation drawer; each was visually inspected (reports/ is gitignored).
- Desktop: `npm run test:desktop` passes the embedded-backend workflow, restart and persistence. A freshly built `linux-unpacked` package passes `desktop-window-smoke.mjs` with `ORBIT_DESKTOP_WINDOW_WORKFLOW=1` under `xvfb`: login → merge, renderer isolation, upgrade/restart and graceful quit.
- Not rerun: mutation and coverage. They are scoped to `packages/core` domain code, which this renderer-only change does not touch; the last recorded results remain in the Issue #38 section.
- No live `fa` model call was made; the deterministic fake agent produced the workflow evidence, and no live-model success is claimed.

## Issue #42: support bundle permissions on a fresh install

Scope: a fresh Compose `support` volume must be writable by the documented unprivileged `ops`
service, so `ops:support-bundle` succeeds without `--user root` or a host `chown`. The bundle stays
redacted and owner-only (0600 file in a 0700 directory); other ops paths and backup/restore behavior
are unchanged. No credential or bundle content is added to Git.

| #   | Type              | Status | Command or artifact                                                                                           | Reason                                                                                                                                                                                  |
| --- | ----------------- | ------ | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Unit tests        | run    | `npm run test:unit`                                                                                           | 17 files / 129 tests in 9.29 s, including the new ops-image regression that requires `/data/support` to be pre-created, node-owned and 0700 while ops stays `USER node`.                |
| 2   | Component tests   | run    | `npx vitest run tests/component/observability.spec.ts tests/component/operations.spec.ts --testTimeout=60000` | 2 files / 10 tests: a pre-existing 0755 support directory is tightened to 0700, the bundle is 0600 and redacted, and the backup/restore/upgrade drill still passes.                     |
| 4   | Contract tests    | run    | `npm run test:contract`                                                                                       | 5 files / 36 tests: no DTO, OpenAPI, `fa` adapter or `.orbit.yml` contract changed.                                                                                                     |
| 7   | Smoke tests       | run    | `npm run test:smoke`                                                                                          | The running Compose stack is healthy (postgres/api/worker/web), `migrate` exited 0, worker `fa` preflight passed 7/7, readiness is 200 and the web page is 200.                         |
| 10  | Mutation tests    | skip   | `npm run test:mutation`                                                                                       | Stryker is scoped to `run-policy.ts`/`run-state.ts`, which this operations fix does not change.                                                                                         |
| 12  | Static analysis   | run    | `npm run typecheck`                                                                                           | Strict TypeScript passes for the database observability module and the new regression test.                                                                                             |
| 13  | Lint / formatting | run    | `npm run lint`; `npm run format:check`                                                                        | ESLint passes (3 pre-existing React hook warnings) and Prettier is clean.                                                                                                               |
| 19  | Penetration tests | skip   | none                                                                                                          | No endpoint, authorization or input boundary changed; the ops container keeps uid 1000, `no-new-privileges` and `cap_drop: ALL`, and no root user or privileged init service was added. |
| 20  | Threat modeling   | run    | Design `securityReview`; `git diff --check`; secret inspection                                                | The support directory is owner-only, the bundle remains allowlist-only and redacted, and CI checks modes plus absence of the deployment URL/password without printing either.           |
| 21  | Dependency audit  | skip   | `npm run audit`                                                                                               | No dependency or lockfile changed.                                                                                                                                                      |

Contract-first check: `npx vitest run tests/unit/ops-image.spec.ts` failed before the fix
(`Dockerfile.ops` did not create `/data/support`) and passes after.

Real-artifact evidence:

- Fresh Compose project `orbit42` with fresh named volumes, running the documented command as the
  default user: `docker compose --profile ops run --rm ops npm run ops:support-bundle` succeeded.
  Inside the container the bundle was owned by uid 1000, the file mode was 0600, the support
  directory mode was 0700, the format was `orbit-support-bundle` v1, and the serialized bundle
  contained neither `DATABASE_URL` nor its password.
- On the same fresh stack, after migrations, `db:backup` produced a manifest and
  `db:verify-backup --backup <path>` verified the four applied migrations and the repository count;
  the component operations drill above also covers restore, upgrade and rollback.
- `npm run typecheck`, `npm run lint` and `npm run format:check` pass.
- CI now builds the ops image and runs the support-bundle permission/redaction check as part of the
  deployment job, so a fresh-volume regression fails the pipeline.

## Issue #49: final beta candidate with the admin dashboard and release fixes

Scope: cut `0.1.0-rc.4` after #40, #42, #43 and #44, rebuild every release artifact from reviewed
main, and re-run the artifact-based and packaged-live acceptance without publishing a stable
release. The release gate keeps the deterministic fake agent; the live `fa` run is recorded
separately with the user-approved `opencode-go/subq-savant-1.4-free` model.

| #   | Type              | Status | Command or artifact                                                                                           | Reason                                                                                                                                                                                              |
| --- | ----------------- | ------ | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Unit tests        | run    | `npm run test:unit`                                                                                           | 17 files / 129 tests pass; the merge-policy regression suite is unchanged.                                                                                                                          |
| 4   | Contract tests    | run    | `npm run test:contract`                                                                                       | 5 files / 36 tests pass; the release `fa` adapter contract is unchanged.                                                                                                                            |
| 5   | Acceptance tests  | run    | `npm run test:acceptance`; `npm run release:drill -- --restore --upgrade`; `node scripts/live-acceptance.mjs` | Fake-agent acceptance against the artifact deployment, the fresh-directory release drill (acceptance, backup/verify, upgrade, restore) and a packaged live `fa` acceptance all pass.                |
| 6   | Regression tests  | run    | `npm run release:verify`; `npm run test:ui`                                                                   | Manifest/checksum provenance matches final HEAD; both browser viewports complete login → approval → merge.                                                                                          |
| 7   | Smoke tests       | run    | `npm run test:smoke`; `npm run verify:production-profile`; `npm run verify:production-smoke`                  | Artifact stack healthy with worker `fa` preflight 7/7; the HTTPS ingress passes with HSTS/CSP and a Secure cookie.                                                                                  |
| 10  | Mutation tests    | run    | `npm run test:mutation`                                                                                       | 99.15% against the 80% break threshold.                                                                                                                                                             |
| 12  | Static analysis   | run    | `npm run typecheck`                                                                                           | Strict TypeScript passes.                                                                                                                                                                           |
| 13  | Lint tests        | run    | `npm run lint`; `npm run format:check`                                                                        | ESLint passes (3 pre-existing React hook warnings) and Prettier is clean.                                                                                                                           |
| 14  | Coverage tests    | run    | `npm run test:coverage`                                                                                       | 86.82% statements, 90.82% lines, 77.15% branches, 84.36% functions.                                                                                                                                 |
| 15  | Performance tests | run    | `npm run test:performance`                                                                                    | p95 upper bound 178 ms (limit 300), 0.00% errors (limit 1%), 1320.6 req/s.                                                                                                                          |
| 17  | Usability tests   | skip   | none                                                                                                          | No moderated session; the automated browser and axe checks are the proxy (`RR-8`).                                                                                                                  |
| 18  | UI/UX tests       | run    | `npm run test:ui`                                                                                             | 10 passed / 2 opt-in screenshots skipped on Chromium desktop + Pixel 7: dashboard drawer/focus, computed styles/CSP, stored-XSS, axe and full workflow.                                             |
| 19  | Penetration tests | run    | `npm run test:security`; `tests/ui/security.spec.ts`                                                          | 6 files / 21 tests plus the browser stored-XSS regression on both viewports.                                                                                                                        |
| 20  | Threat modeling   | run    | Design `securityReview`; support-bundle inspection; `git diff --check`; secret inspection                     | Live `fa` receives one credential by environment name only; the support bundle is 0700/0600 with no deployment credential; the release manifest pins image ids and SHA-256; no secret is committed. |
| 21  | Dependency audit  | run    | `npm run audit`                                                                                               | 0 high/critical; 12 moderate dev-tool advisories remain (`RR-4`).                                                                                                                                   |

Contract-first check: `npm run release:verify` failed before the refresh (`manifest source commit
8c8d436 is not HEAD a467e4f`) and passes after the rc.4 manifest is regenerated at the final HEAD.

Real-artifact evidence:

- `npm run verify` passes: typecheck, lint, format, unit 129, contract 36, fuzz 6, property 13,
  coverage, mutation 99.15% and audit.
- Release drill `26076cfd-…`: 11 steps in 113 s, pinned images, `up --no-build`, worker preflight
  7/7, acceptance with pre-approval merge denied (409), verified backup with 0 alerts, compatible
  upgrade and restore with the acceptance project present.
- Rollback within one version: backup → verify → upgrade → `db:rollback --confirm` restored the
  database and 11 repositories; the stack restarted and smoke returned 200.
- Artifact browser suite: desktop run `6b8e7b91-…` and Pixel 7 run `26c8d35a-…`, both merged after
  human approval with gates `security`+`tests` and approved review.
- Packaged desktop: artifact inspection, headless workflow/recovery, source Electron window and
  the extracted AppImage window all pass under `xvfb`, including restart and graceful quit.
- Fresh non-root support bundle: uid 1000, directory 0700, file 0600, 0 credential values leaked.
- Packaged live `fa` acceptance: run `b9e0b99b-…` passed in 83.6 s with gates `security`+`tests`,
  approved review, pre-approval merge denied (409), approval and merge `c1b7a6f5…`, 6 transitions;
  redacted report only in `reports/live-fa-acceptance-packaged-rc4.json`.
- Not run: a two-version rollback (no earlier published release), a physical clean host/desktop,
  artifact signing and a moderated usability session.

## Issue #50: admin dashboard UX aligned with the shadcn-admin reference

Scope: the authenticated web shell (grouped collapsible sidebar, compact top bar, contextual page
actions, summary cards, tabs, responsive stacked cards and drawer), a keyboard-only Cmd/Ctrl+K
command palette built from real project data and client actions, and a persisted light/dark/system
theme using the documented Ant Design algorithms. The approval information architecture, run state
machine and merge policy are unchanged. Ant Design 6 stays in place; this is not a shadcn switch.

| #   | Type              | Status | Command or artifact                                                                               | Reason                                                                                                                                                                                                                                                                                                                                                                                    |
| --- | ----------------- | ------ | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Unit tests        | run    | `npm run test:unit`                                                                               | 17 files / 129 tests pass; no backend unit changed and the merge-policy regression stays green.                                                                                                                                                                                                                                                                                           |
| 4   | Contract tests    | run    | `npm run test:contract`                                                                           | 5 files / 36 tests pass; no DTO, OpenAPI, `fa` adapter or `.orbit.yml` contract changed.                                                                                                                                                                                                                                                                                                  |
| 7   | Smoke tests       | skip   | `npm run test:smoke`                                                                              | The long-running local Compose stack has no completed `migrate` container to inspect (`state=missing`); the web/api/worker/postgres services are healthy. A fresh stack runs it in CI and in the release drill.                                                                                                                                                                           |
| 12  | Static analysis   | run    | `npm run typecheck`; `antd lint apps/web/src --format json`                                       | Strict TypeScript passes and the Ant Design CLI reports 0 issues (after replacing the deprecated Steps `progressDot` with `type="dot"`).                                                                                                                                                                                                                                                  |
| 13  | Lint tests        | run    | `npm run lint`; `npm run format:check`                                                            | ESLint and Prettier are clean.                                                                                                                                                                                                                                                                                                                                                            |
| 18  | UI/UX tests       | run    | `npm run test:ui`; `ORBIT_CAPTURE_SCREENSHOTS=1 npx playwright test tests/ui/screenshots.spec.ts` | 12 passed / 2 opt-in screenshot tests skipped on Chromium desktop + Pixel 7. Covers drawer focus return, sidebar collapse, palette keyboard navigation and empty state, theme persistence/system following, computed styles/CSP with `script-src 'self'`, axe in light and dark, and the full login → approval → merge workflow. 17 before/after screenshots were captured and inspected. |
| 19  | Penetration tests | run    | `npm run test:security`; `tests/ui/security.spec.ts`                                              | 6 files / 21 tests pass against PostgreSQL testcontainers; the browser stored-XSS regression (now including the palette) stays inert on both viewports.                                                                                                                                                                                                                                   |
| 20  | Threat modeling   | run    | Design `securityReview`; `git diff --check`; secret inspection                                    | No new API surface or credential. Project names remain React text nodes, the theme preference is an allowlisted non-secret localStorage value, focus stays trapped/returned in Modal/Drawer, and no inline script was added.                                                                                                                                                              |
| 21  | Dependency audit  | run    | `npm run audit`                                                                                   | 0 high/critical; the 12 pre-existing moderate dev-tool advisories remain (`RR-4`).                                                                                                                                                                                                                                                                                                        |

Contract-first check: `npx playwright test tests/ui/command-palette.spec.ts --project=chromium-desktop`
failed before the change (the Command palette dialog was not visible after Control+K) and passes after.

Real-artifact evidence:

- `npm run typecheck`, `npm run lint`, `npm run format:check` and `npm run build -w @orbit/web` pass.
- `npm run test:unit` 17 files / 129 tests, `npm run test:contract` 5 files / 36 tests and
  `npm run test:security` 6 files / 21 tests pass.
- Playwright desktop + Pixel 7: 12 passed, 2 opt-in screenshot tests skipped. The full workflow still
  reaches `AWAITING_APPROVAL`, records human approval and merges only afterwards.
- Before/after screenshots for projects, project, run approval, command palette and light/dark
  variants (desktop and mobile) are in the gitignored `reports/ui-redesign/after` directory.
- Not run: production HTTPS smoke, real Electron window/packaged checks, mutation testing, a
  moderated usability session, and the whole `npm run verify` aggregate. They need a production
  profile, a packaged desktop build or a fresh release stack; the UI change touches none of their
  runtime code, and CI runs the aggregate gate.

## Issue #56: replace the web UI with Tailwind CSS v4 + shadcn/ui

Scope: `apps/web` only. Ant Design 6 and `@ant-design/icons` are removed and the presentation layer is
rebuilt from owned shadcn-style components on Radix primitives, compiled Tailwind CSS v4 and a
class-based light/dark/system theme. Routes, the API client, `use-run-feed`, contracts, authorization
and the human-approval merge policy are unchanged.

| #   | Type              | Status | Command or artifact                                            | Reason                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --- | ----------------- | ------ | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Unit tests        | run    | `npm run test:unit`                                            | 17 files / 129 tests pass, including `tests/unit/web-csp.spec.ts`: both nginx configs stay identical, `script-src 'self'`, and the style relaxation does not leak into scripts.                                                                                                                                                                                                                                                          |
| 4   | Contract tests    | run    | `npm run test:contract`                                        | 5 files / 36 tests pass; no DTO, OpenAPI, `fa` adapter or `.orbit.yml` contract changed.                                                                                                                                                                                                                                                                                                                                                 |
| 6   | Regression tests  | run    | `npx vitest run tests/domain/run-policy.spec.ts`               | The fail-closed merge policy is untouched and green.                                                                                                                                                                                                                                                                                                                                                                                     |
| 8   | Fuzz tests        | run    | `npm run test:fuzz`                                            | 3 files / 6 tests pass; no parser changed.                                                                                                                                                                                                                                                                                                                                                                                               |
| 9   | Property tests    | run    | `npm run test:property`                                        | 3 files / 13 tests pass; no state-machine or redaction invariant changed.                                                                                                                                                                                                                                                                                                                                                                |
| 12  | Static analysis   | run    | `npm run typecheck`                                            | Strict TypeScript passes across the new typed UI primitives and pages.                                                                                                                                                                                                                                                                                                                                                                   |
| 13  | Lint/formatting   | run    | `npm run lint`; `npm run format:check`                         | ESLint reports 0 errors (2 fast-refresh warnings for exported cva variant helpers) and Prettier is clean.                                                                                                                                                                                                                                                                                                                                |
| 18  | UI/UX tests       | run    | `npm run test:ui`; `npm run test:a11y`                         | 12 passed / 2 opt-in screenshot tests skipped on Chromium desktop + Pixel 7. Covers sidebar collapse, mobile sheet focus return, palette keyboard-only navigation and empty state, theme persistence/system following, computed Tailwind styles with no CSP console errors, axe in light and dark, no horizontal overflow, and the full login -> dispatch -> live run -> gates/review -> exact diff -> human approval -> merge workflow. |
| 19  | Penetration tests | run    | `npm run test:security`; `tests/ui/security.spec.ts`           | 6 files / 21 tests pass against PostgreSQL testcontainers; stored project/story/palette payloads stay inert text in the browser on both viewports.                                                                                                                                                                                                                                                                                       |
| 20  | Threat modeling   | run    | Design `securityReview`; `git diff --check`; secret inspection | No backend or authorization change and no new network origin. Agent/user text remains React text nodes (no `dangerouslySetInnerHTML`); Radix owns dialog/sheet/menu focus management; the theme preference stays a validated non-secret localStorage value. `script-src` is unchanged and the `style-src` reason is updated from AntD CSS-in-JS to Radix inline positioning (RR-11).                                                     |
| 21  | Dependency audit  | run    | `npm audit --audit-level=high`                                 | 0 high/critical. New dependencies are Radix (MIT), Tailwind (MIT), lucide-react (ISC), cva (Apache-2.0), clsx (MIT) and tailwind-merge (MIT).                                                                                                                                                                                                                                                                                            |

Contract-first check: `grep -rn "from 'antd'\|@ant-design" apps/web/src` reported 23 imports in 13 files
before the change and 0 after; `grep -o "\.ant-[a-z-]*" apps/web/dist/assets/*.css` reports nothing in
the built bundle.

Real-artifact evidence:

- `npm run typecheck`, `npm run lint`, `npm run format:check` and `npm run build -w @orbit/web` pass.
- `npm run test:unit` 17/129, `npm run test:contract` 5/36, `npm run test:security` 6/21, `npm run test:fuzz`
  3/6 and `npm run test:property` 3/13 pass.
- Playwright desktop + Pixel 7: 12 passed, 2 opt-in screenshot tests skipped; axe light and dark have
  no WCAG 2 A/AA violations.
- `npm run verify:production-smoke` passes through the HTTPS ingress: Tailwind tokens and button/card
  styles apply, no CSP console violations, `script-src 'self'` and the session cookie stay strict.
- `npm run test:desktop:window` (Electron window over CDP) and `npm run test:desktop:bundled`
  (packaged backend workflow: login -> project/story -> dispatch -> gates/review -> approval -> merge,
  restart/upgrade preservation) pass.
- Before/after screenshots for login, projects, project, run approval, palette and sheet in light and
  dark (desktop + Pixel 7) are in the gitignored `reports/ui-redesign/{before,after}` directories and
  were visually inspected.
- Not run: `npm run test:mutation`, the aggregate `npm run verify`, a fresh electron-builder package
  (the existing release artifacts predate this UI), and a moderated usability session.

## Issue #61: split stories and runs into their own pages

Scope: `apps/web` routing and presentation plus the browser test helpers. The project overview keeps
identity, configuration, counts and navigation; the story list, create form, pre-dispatch guidance and
dispatch live on `#/projects/:id/stories`; the run list lives on `#/projects/:id/runs`. The API,
authorization, run state machine and human-approval merge policy are unchanged.

| #   | Type              | Status | Command or artifact                                                                               | Reason                                                                                                                                                                                                                                                                                                                                                                                                       |
| --- | ----------------- | ------ | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Unit tests        | run    | `npm run test:unit`                                                                               | 18 files / 137 tests pass, including the new `tests/unit/router.spec.ts` direct-load matrix for both project sections and the unknown-section fallback.                                                                                                                                                                                                                                                      |
| 4   | Contract tests    | run    | `npm run test:contract`                                                                           | 5 files / 36 tests pass; no DTO, OpenAPI, `fa` adapter or `.orbit.yml` contract changed.                                                                                                                                                                                                                                                                                                                     |
| 7   | Smoke tests       | run    | `npm run verify:production-smoke`; `npm run test:desktop:window`                                  | The HTTPS ingress passes with Tailwind styles and no CSP violations; the Electron window smoke passes two launches, renderer isolation, project creation, upgrade preservation and graceful quit under `xvfb`.                                                                                                                                                                                               |
| 12  | Static analysis   | run    | `npm run typecheck`                                                                               | Strict TypeScript passes for the extended `Route` union and the three project pages.                                                                                                                                                                                                                                                                                                                         |
| 13  | Lint/formatting   | run    | `npm run lint`; `npm run format:check`                                                            | ESLint reports 0 errors (2 pre-existing fast-refresh warnings in UI primitives) and Prettier is clean.                                                                                                                                                                                                                                                                                                       |
| 18  | UI/UX tests       | run    | `npm run test:ui`; `ORBIT_CAPTURE_SCREENSHOTS=1 npx playwright test tests/ui/screenshots.spec.ts` | 12 passed / 2 opt-in screenshot tests skipped on Chromium desktop + Pixel 7. Covers direct URL load and refresh for both new routes, sidebar/sheet selected state, sheet close plus focus on route change, overview without the bundled lists, axe in light and dark, no horizontal overflow, and the full login -> stories -> dispatch -> runs -> approval -> merge workflow. Screenshot capture: 2 passed. |
| 19  | Penetration tests | run    | `npm run test:security`; `tests/ui/security.spec.ts`                                              | 6 files / 21 tests pass against PostgreSQL testcontainers; hostile project and story text stays inert in the breadcrumb and story list on both viewports.                                                                                                                                                                                                                                                    |
| 20  | Threat modeling   | run    | Design `securityReview`; `git diff --check`; secret inspection                                    | No backend or authorization change and no new network origin. Agent/user text remains React text nodes; the mobile sheet closes on navigation and route focus moves to main, except when the command palette deliberately restores its trigger.                                                                                                                                                              |
| 21  | Dependency audit  | run    | `npm run audit`                                                                                   | 0 high/critical; the 12 pre-existing moderate dev-tool advisories remain (`RR-4`).                                                                                                                                                                                                                                                                                                                           |

Real-artifact evidence:

- `npm run typecheck`, `npm run lint`, `npm run format:check` and `npm run build -w @orbit/web` pass.
- `npm run test:unit` 18/137, `npm run test:contract` 5/36 and `npm run test:security` 6/21 pass.
- Playwright desktop + Pixel 7: 12 passed, 2 opt-in screenshot tests skipped; the screenshot spec
  passes separately with `ORBIT_CAPTURE_SCREENSHOTS=1`.
- `npm run verify:production-smoke` passes through the HTTPS ingress: readiness 200, HSTS/nosniff/CSP,
  Secure/HttpOnly/SameSite=Strict cookie, no plaintext publication, Tailwind styles and no CSP errors.
- `npm run test:desktop:window` passes under `xvfb`: two window launches, isolation, project creation,
  upgrade preservation and graceful quit.
- Project overview, stories and runs screenshots in light and dark (desktop + Pixel 7) are in the
  gitignored `reports/ui-redesign/after` directory and were visually inspected.
- Not run: mutation, coverage, performance, the aggregate `npm run verify`, and a moderated usability
  session. CI runs the aggregate gate; the change touches only web routing and presentation.
