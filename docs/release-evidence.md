# Release evidence: MVP human-approved vertical slice

Release gate for the "MVP: Human-Approved Vertical Slice" milestone (issue #9). Every number below
was produced by a command in this repository against the real Docker Compose artifact with the
deterministic fake agent; nothing is a live-model claim. Reports are written under `reports/`
(gitignored) and are reproducible with the commands in [release-runbook.md](./release-runbook.md).

- Date: 2026-12-19
- Under test: `main` at `a4a1c17` plus the issue #9 branch (evidence scripts and documentation only;
  no runtime behavior changed).
- Environment: Linux x86_64 (Ubuntu 24.04.5 LTS, kernel 7.0.0-1020-azure), 2 vCPU, 7.7 GiB RAM,
  Node.js v24.23.0, npm 12.2.3, Docker 29.1.3, Compose 2.40.3, PostgreSQL 18.1, stack from
  `compose.yaml` at `http://127.0.0.1:8080`.
- Verdict: **PASS** for the release gate, with the residual risks and deferred follow-ups listed
  below.

## Required SLOs

| SLO                                 | Target                                     | Measured                                                                                                   | Result                             |
| ----------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| API liveness/readiness              | HTTP 200, database connected               | `200 {"status":"ok","service":"orbit-api"}`, `200 {"status":"ready","database":"connected"}`               | met                                |
| Compose smoke                       | passes within 60 s                         | passed within the 60 s limit; all four services healthy, `migrate` exited 0                                | met                                |
| Unit + merge-policy regression      | passes within 10 s                         | 9 files / 61 tests in 3.96 s (merge-policy suite included)                                                 | met                                |
| 30-user read-only latency           | p95 < 300 ms                               | 132 ms p97.5 upper bound (p97.5 ≥ p95, so p95 ≤ 132 ms)                                                    | met                                |
| Read error rate                     | < 1%                                       | 0.00% over 20,909 requests, 2,090.9 req/s                                                                  | met                                |
| Coverage                            | statements/lines ≥ 80%, merge core ≥ 90%   | statements 87.44% (850/972), lines 91.37% (795/870); per-file merge-core thresholds pass                   | met                                |
| Merge-core mutation score           | ≥ 80%                                      | 99.15% (run-policy 100%, run-state 98.18%; 116 killed, 1 survived)                                         | met                                |
| Dependency audit                    | no high/critical advisory                  | 0 high/critical; 14 moderate (`RR-4`)                                                                      | met                                |
| Merge without human approval        | 0 occurrences                              | `POST /merge` before approval → `409 RUN_NOT_MERGEABLE`; run stayed `AWAITING_APPROVAL`                    | met                                |
| Merged commit matches approved diff | exact                                      | merged commit's second parent = approved commit; approved commit is the merge base; diff SHA-256 identical | met                                |
| Browser workflow                    | desktop + mobile                           | 4 Playwright tests passed (workflow + a11y on Chromium desktop and Pixel 7)                                | met                                |
| Accessibility                       | no axe WCAG 2 A/AA or 2.1 A/AA violations  | 2 tests passed (desktop + mobile) on login, projects, project and awaiting-approval run pages              | met                                |
| Security suite                      | passes                                     | 2 files / 10 tests (authorization matrix + merge authorization)                                            | met                                |
| `fa` argument contract              | json and rpc verified without model access | 32 contract tests passed, including `--mode json                                                           | rpc --print --no-session <prompt>` | met |
| Dispatch idempotency                | same key returns the same run              | replay returned the original run id with `idempotentReplay: true`                                          | met                                |

## End-to-end acceptance evidence

### API flow (`npm run test:acceptance`, `reports/acceptance.json`)

Login → project → refined story → idempotent dispatch → `AWAITING_APPROVAL` → gates `security` and
`tests` passed → approved review → exact diff recorded → human approval → merge → audited
transitions. Run `7b706b27-885c-4ccc-8c0f-f72131d92858`, approved commit
`16367b7b5432af0049a25e92d83df021a9f1bb85`, merged commit
`a5643b0ab7b9b56bf915ad1e1d57e34b4e73f661`.

### Browser flow (`npm run test:ui`, `reports/browser-execution.json`)

The real browser (Chromium, 1280×720 desktop and 412×839 Pixel 7) performs the same journey
through the nginx origin: local login, project and refined story creation, dispatch, live event
monitoring, gate/review/exact-diff inspection, explicit approval, and the separate acknowledged merge
action. Each project records its run evidence:

| Project          | Run                                    | Approved commit                            | Merged commit                              | Gates           | Diff SHA-256                                                       |
| ---------------- | -------------------------------------- | ------------------------------------------ | ------------------------------------------ | --------------- | ------------------------------------------------------------------ |
| chromium-desktop | `5d3c3bd3-eb5d-47ef-a9e1-6e9359b39784` | `6fab76247323d15a0ae0150b86298121ffce009d` | `21dc3e10bfbbdf29c158a338a2a1a3cda4626749` | security, tests | `0ef2579a7368eeb65f4cff5ffa501a7647199f868f84fe5716c29ada97dfd7f6` |
| chromium-mobile  | `d38d4e4d-0bf2-4bc8-b855-9e7752c711be` | `9fd5156da87238ae8da9afe4ca81726812512fbe` | `6c8caabe12d0e0d19b1ed1d0651cc8201ffe5261` | security, tests | `16773614f80966f8f74f933e478f26949e26e86b86d78abae17d59b028f99df7` |

Both records have `reviewStatus: approved`, `mergeAfterApproval: true`, and the full transition
chain `null->QUEUED:user → QUEUED->RUNNING:worker → RUNNING->TESTING:worker →
TESTING->AWAITING_APPROVAL:worker → AWAITING_APPROVAL->MERGING:user → MERGING->MERGED:user`.

### Release evidence capture (`npm run verify:release`, `reports/release-evidence.json`)

Run `92a5a817-3c05-4142-a738-c7e2ba95294f` in project `78a366fe-4606-413b-a53c-b08e12c05309`:

- Health: `/health/live` → `200 {"status":"ok","service":"orbit-api"}`; `/health/ready` →
  `200 {"status":"ready","database":"connected"}`.
- Ordered events (10 before approval): `run.queued`, `run.started`, `agent.message`, `agent.file`,
  `agent.done`, `gates.started`, `gate.completed` ×2, `review.completed`, `evidence.ready`. After
  the post-approval merge the stream also contains `merge.denied`, `human.approved`,
  `merge.started`, `merge.completed`.
- Gates: `security` passed, `tests` passed. Review: `approved` by
  `orbit-independent-reviewer-v1`. Diff: 1,111 bytes, 4 stat lines, SHA-256
  `97186b49c8aa0a3d030765d573b9a89da94cbca9b5145b9c3a32f22c4cd6f91a`.
- Pre-approval merge attempt: HTTP 409 `RUN_NOT_MERGEABLE`; run remained `AWAITING_APPROVAL`, and
  the denial was audited as `merge.denied`.
- Approval: commit `be3cfb6500fa3d779f6fbe26b353f64e1283bb61` at `2026-12-19T12:44:51.866Z`.
- Merge: `MERGED` at `4504d24c6533fbdabb022b5db07e0964acfd1f85`.
- Final Git evidence read from `/data/repositories/<projectId>.git`: default branch head equals the
  merged commit; `merged^2` equals the approved commit; the merge base equals the approved commit;
  the approved commit is an ancestor of the merged commit; and `git diff merged^1 merged` has the
  exact same SHA-256 as the diff recorded before approval.

## Quality, performance, usability, accessibility, security

- **Quality**: `typecheck`, `lint` (0 errors, 3 pre-existing React hook warnings), `format:check`,
  unit (61), contract (32), fuzz (6), property (13), coverage (22 files / 133 tests) and mutation
  (99.15%) all pass.
- **Performance**: 30 connections for 10 s per endpoint after warm-up: `/health/ready` p97.5 47 ms,
  `/api/auth/me` 72 ms, `/api/projects` 132 ms; 0 non-2xx, 0 errors, 0 timeouts.
- **Usability**: the moderated script with tasks T1–T8 and Nielsen ratings exists in
  [usability-review.md](./usability-review.md). The automated task-completion proxy (the browser
  workflow above, including keyboard skip link and responsive layout checks) passes. No moderated
  participant session was recorded in this environment (`RR-8`).
- **Accessibility**: axe WCAG 2 A/AA and 2.1 A/AA pass on the login, projects, project and
  awaiting-approval run pages at desktop and phone viewports.
- **Security**: the authorization/IDOR matrix and the merge-authorization suite pass (10 tests);
  no high/critical dependency advisory. Threat-model consolidation: every threat `T1`–`T20` in
  [THREAT_MODEL.md](../THREAT_MODEL.md) still maps to a test or an accepted residual risk. This
  release adds direct artifact-level proof for `T12`/`T13`/`T15` (no pre-approval merge; merged
  commit's second parent and exact diff equal the approved ones) and for `T20` (performance gate).

## `fa` adapter and live-model separation

The release gate uses the deterministic fake agent. Real `fa` invocation construction is verified
without a model call by `tests/contract/fa-adapter.spec.ts`, which asserts the exact argv
`fa --mode json|rpc --print --no-session <prompt>`, the allowlisted child environment, workspace-local
HOME/TMPDIR, and the file-size rlimit. A live-model run is a separate, credentialed activity and is
**not** claimed here (`RR-7`); see the runbook section "Live model testing".

## Residual risks

Existing accepted risks `RR-1`–`RR-6` are unchanged (see `THREAT_MODEL.md`): per-address login limit
without account lockout, no dedicated SQL-injection regression test, no dedicated XSS regression
test, moderate dependency advisories, a human-reviewed rather than tested CI workflow, and trusted
migrations. New for this release:

- **RR-7** – The live `fa` model path is not exercised by the release gate; only the deterministic
  fake agent and the `fa` argv contract are. Revisit when a credentialed provider run is scheduled.
- **RR-8** – No moderated usability session is recorded for this release; the automated browser and
  accessibility checks are the proxy. Revisit before exposing Orbit to external users.

## Deferred follow-up work

1. Credentialed live-model acceptance run (`ORBIT_AGENT_MODE=fa` with provider credentials), recorded
   separately from this evidence.
2. Moderated usability sessions for T1–T8 on desktop and phone, filling the observation sheet.
3. Formal verification (`#11`) and micro-benchmarks (`#16`) remain intentionally skipped; their
   replacement evidence is the exhaustive run-state property suite and the end-to-end performance
   scenario.
4. Close the GitHub milestone after this pull request is reviewed, approved, merged, and issue #9 is
   closed. The release gate itself does not merge.
