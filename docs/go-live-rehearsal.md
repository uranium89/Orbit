# Go-live rehearsal: Orbit 0.1.0-rc.3 (issue #29)

Status: **rehearsal complete, product-owner decision pending**. This report records what was
actually executed, what passed, what failed and what remains unproven. It contains a
recommendation only: the product owner records the final GO or NO-GO.

- Date: 2026-12-20
- Candidate: `0.1.0-rc.3` (Ant Design UI), source tree `aafddd88` = HEAD `af2a560` tree;
  `MANIFEST.json` records source commit `8a0e5d4`, which is an ancestor of HEAD with the same tree.
- Environment: Linux x86_64, 2 vCPU, 7.7 GiB RAM, Ubuntu 24.04 userland. Node v24.23.0, npm 12.2.3,
  Docker 29.1.3, Compose 2.40.3, PostgreSQL 18.1, Playwright 1.66.1, `fa` (pi CLI) 0.4.0.
- Issue: [#29](https://github.com/uranium89/Orbit/issues/29). Depends on #28, #35, #38.

Nothing in this document is a claim about a physical host, a physical desktop, a signed artifact or
external users: those were not available and are listed as residual risks instead.

## What was run

| #   | Scenario                            | Command / path                                                                                                   | Result                                                                                                                                                                                                                              |
| --- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Bundle integrity                    | `cd release && sha256sum -c SHA256SUMS`                                                                          | **PASS**: 7/7 artifacts OK.                                                                                                                                                                                                         |
| 2   | Manifest provenance                 | `node scripts/release.mjs verify --staging release --allow-ancestor`                                             | **PASS** (used by the drill). Plain `npm run release:verify` fails because the manifest commit is an ancestor of HEAD, not HEAD; expected and documented.                                                                           |
| 3   | Fresh-directory artifact install    | `npm run release:drill -- --restore --upgrade --keep --directory /tmp/orbit-go-live-29`                          | **PASS** (10 steps, 85 s): pinned images, `up --no-build`, health/web, fake-agent acceptance, backup+verify, upgrade, restore.                                                                                                      |
| 4   | Real `fa` acceptance                | `npm run test:acceptance:live` against a `fa`-mode stack (see below)                                             | **PASS** on the source stack (run `d31a3ab4`); two earlier attempts failed and are recorded. Not run inside the packaged worker image (no `fa` binary there).                                                                       |
| 5   | Human approval is mandatory         | Drill acceptance, live acceptance and Playwright workflow                                                        | **PASS**: pre-approval merge denied with HTTP 409 every time; merge only after explicit approval; transitions audited.                                                                                                              |
| 6   | Backup / verify / restore / upgrade | `release:drill -- --restore --upgrade` + `db:verify-backup`                                                      | **PASS**: pre-upgrade backup, compatible schema, restore preserved the acceptance project.                                                                                                                                          |
| 7   | Rollback                            | `db:rollback --backup <pre-upgrade> --confirm` on the kept artifact stack, then restart and `npm run test:smoke` | **PASS within one version**: safety backup created, DB restored, 1 repository restored, smoke passed, project present, `git fsck --strict` OK, `main` head = merged commit. Two-version rollback not possible (no earlier release). |
| 8   | Incident response                   | Injected PostgreSQL outage, then `ops:alerts` / recovery                                                         | **PASS**: `DATABASE_UNAVAILABLE` / `critical` (exit 2) during the outage; alerts empty and all services healthy after recovery.                                                                                                     |
| 9   | Support readiness                   | `ops:support-bundle`, bundle redaction inspection                                                                | **PARTIAL**: default path fails with EACCES (`F1`); `--user root` workaround produced a bundle with no deployment secret.                                                                                                           |
| 10  | Capacity / performance              | `npm run test:performance` against the artifact stack                                                            | **PASS**: p95 upper bound 179 ms (limit 300), error rate 0.00% (limit 1%), 1,588 req/s, 30 connections.                                                                                                                             |
| 11  | Browser workflow / usability proxy  | `npx playwright test` (desktop + Pixel 7) against the artifact stack                                             | **PASS**: 8 passed, 2 opt-in screenshot tests skipped. No moderated external-user session.                                                                                                                                          |
| 12  | Packaged desktop                    | `npm run verify:desktop:artifact`; `npm run test:desktop:window` under `xvfb`                                    | **PASS** (artifact inspection; window workflow twice including upgrade relaunch and graceful quit). **No physical desktop.**                                                                                                        |
| 13  | Baseline static/unit gate           | `npm run test:unit`                                                                                              | **PASS**: 15 files, 117 tests, 13 s (the 10 s unit target was exceeded on this host; environment-dependent).                                                                                                                        |

## Live `fa` acceptance (separate from fake-agent runs)

The user approved a real acceptance run with `opencode-go/subq-savant-1.4-free` (a **Free** model, no
paid call). Credentials were handled within the supported adapter boundary:

- Configuration names: `ORBIT_AGENT_MODE=fa`, `ORBIT_FA_PROVIDER=opencode-go`,
  `ORBIT_FA_MODEL=subq-savant-1.4-free`, `ORBIT_FA_CREDENTIAL_ENV=OPENCODE_API_KEY`,
  `ORBIT_FA_OUTPUT_MODE=json`, `ORBIT_RUN_TIMEOUT_MS=300000`.
- The installed `fa` auth is an OAuth credential in the operator's `fa` auth store. It was read into
  an environment variable (never argv, never printed, never committed) and forwarded by name.
  `PI_CODING_AGENT_DIR`, the host auth file and the host HOME were **not** forwarded: the agent
  child kept its workspace-local HOME/TMPDIR/XDG.
- Evidence: `reports/live-fa-acceptance.json` (gitignored) and the run ids below.

| Attempt | Run id                                 | Outcome                                                                                                                                                                                            |
| ------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1       | `eaef8d88-bc92-46e5-8ed9-eb80749a6efa` | **FAILED** after ~6 min: "Agent produced no file changes". The story was too vague; the agent explored and never edited.                                                                           |
| 2       | `a8067b31-5fdb-4224-a440-605e4630a300` | **FAILED**: the agent made the requested doc change and the tests gate passed, but the scaffold security gate reads `agent.js` and failed ENOENT. Story/scaffold mismatch, not a provider failure. |
| 3       | `ac402c3b-87fb-424e-964f-8aba5503956d` | **PASS** (53.6 s): gates `security`+`tests` passed, review approved, pre-approval merge 409, human approval, merged `3f8ef323`, 6 transitions.                                                     |
| 4       | `d31a3ab4-17d5-466d-81b5-354bf0f93c49` | **PASS** (59.9 s) with the committed `scripts/live-acceptance.mjs`: `QUEUED → RUNNING → TESTING → AWAITING_APPROVAL`, merged `3a6aeeba`, diff SHA-256 `36870e0a…`.                                 |

Provider behavior: no provider error, rate limit or quota rejection was observed. The Free model
reports cost 0; the successful run streamed roughly 113k total tokens (aggregated from streamed
records, so approximate). This is three provider interactions, not a quota or cost study.

**Boundary caveat:** the release worker image does not contain the `fa` CLI
(`command -v fa` → `NO_FA`), so live `fa` acceptance ran on the source stack (host API/worker,
containerized PostgreSQL), not inside the packaged Compose deployment. Real-agent mode in a
packaged deployment currently requires the operator to provide `fa` in the worker environment
(`F2`). Workspace isolation was not weakened for the rehearsal.

**Post-rehearsal update (#43):** the release worker image now bundles `fa` 0.4.0, and a packaged
Compose live acceptance passed separately with `opencode-go/subq-savant-1.4-free` (run
`625f3cdf-…`, 45.3 s, merged `5814090…`, human-approved). It is recorded in `TEST_PLAN.md` and
`docs/release-runbook.md`; the source-stack runs above remain the #29 rehearsal evidence and
`F2` is resolved for this packaged path.

**Final beta candidate refresh (#49):** `0.1.0-rc.4` rebuilds every artifact from reviewed main
after #40/#42/#44 and repeats the artifact drill (upgrade + restore), HTTPS smoke, browser/styling/
a11y/security suites, packaged desktop checks, a fresh non-root support bundle, a one-version
rollback and a packaged live `fa` acceptance (run `b9e0b99b-…`, 83.6 s, human-approved merge). See
`docs/release-candidate.md`. No stable release or tag was published; the GO/NO-GO decision remains
with issue #29.

## Findings

| Id  | Severity | Finding                                                                                                                                                               | Action                                                                                                                                  |
| --- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | Medium   | `ops:support-bundle` fails with `EACCES` on a fresh install: the `/data/support` volume is root-owned while the ops service runs as uid 1000. `--user root` succeeds. | Fixed for fresh volumes by #42 (image pre-creates `0700` `node`-owned `/data/support`); older volumes need a one-time ownership repair. |
| F2  | Medium   | The release worker image has no `fa` binary, so `ORBIT_AGENT_MODE=fa` cannot run in the packaged Compose deployment without an operator-provided binary.              | Follow-up issue; limitation documented.                                                                                                 |
| F3  | Low      | A vague refined story produced a no-op run, and a story that does not match the managed-repo scaffold fails the security gate with an unhelpful ENOENT.               | Follow-up issue; guidance documented.                                                                                                   |
| F4  | Low      | The unit suite took 13 s on this 2 vCPU host, above the 10 s target.                                                                                                  | Observation only.                                                                                                                       |
| F5  | Low      | `npm run release:verify` requires the manifest commit to equal HEAD, while the drill accepts an ancestor with the same tree.                                          | Observation only.                                                                                                                       |

No critical or high product or security blocker was found.

## Residual risks

- **RR-7 (partially addressed):** live `fa` acceptance is recorded on the source stack and, after
  #43, on the packaged Compose deployment with one Free model; other providers, paid quota/cost
  behavior and concurrent agent load remain unproven.
- **RR-8:** no moderated usability session and no real external users; external-user onboarding was
  rehearsed locally by the operator only.
- **No artifact signing or attestation:** the bundle relies on SHA-256 checksums, image ids and
  source provenance.
- **No physical fresh host and no physical desktop:** install and desktop workflows were exercised
  in a clean directory and under `xvfb`.
- **No prior published release:** cross-version upgrade and two-version rollback are unexercised;
  rollback was rehearsed within one version.
- **Single worker, read-only capacity scenario:** no concurrent agent-run load test; agent work is
  bursty and the host has 2 vCPU.
- **Provider quota/cost behavior** is based on three interactions with one Free model; no throttling
  was observed, but this is not a capacity or cost study.
- **F1/F2 workarounds** are operator steps, not product fixes yet.

## Recommendation (not the decision)

**GO for a controlled self-hosted public beta**, conditional on the product owner explicitly
accepting the residual risks above and on tracking `F1`/`F2` as follow-up work. The candidate
survived the rehearsal with no unresolved critical/high product or security blocker, human approval
stayed mandatory, and restore/rollback preserved project, evidence and repository integrity.

If the product owner requires a physical-host and physical-desktop rehearsal, a signed bundle or a
moderated usability session before launch, the recommendation becomes **NO-GO until those are
done**; they are not available in this environment.

The product owner records GO or NO-GO separately, with accepted residual risks and evidence links.

## Reproducing

```sh
git switch issue-29-go-live-rehearsal
npm run test:unit                                   # baseline
npm run release:drill -- --restore --upgrade --keep  # artifact install/upgrade/restore
# For live fa acceptance, run a stack with ORBIT_AGENT_MODE=fa, the provider credential in an
# allowlisted env var, then:
ORBIT_BASE_URL=http://127.0.0.1:<port> npm run test:acceptance:live
```

Reports are written under `reports/` (gitignored): `release-drill.json`,
`live-fa-acceptance.json`, `performance.json`, `acceptance.json`.
