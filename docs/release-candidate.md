# Release candidate: Orbit 0.1.0-rc.4

Status: **release candidate, not go-live**. No stable release has been published and no release
tag has been created. This report records what was built and checked for issue #49 (the final beta
candidate after #40, #42, #43 and #44); the go/no-go decision is issue #29.

- Date: 2026-12-20
- Candidate version: `0.1.0-rc.4` (next prerelease after `0.1.0-rc.3`; no `v*` release tags exist
  in the repository).
- Source: the final commit of the pull request that closes #49, on top of the reviewed main merge
  `a467e4f` (`Merge pull request #48 ... issue-42-support-bundle-permissions`). `MANIFEST.json`
  records the exact source commit and tree, and `npm run release:verify` fails unless they match
  HEAD.
- Release tag: none yet. `.github/workflows/release.yml` creates the prerelease for a
  `v0.1.0-rc.N` tag only after `ci-required` is green and the `release-candidate` environment is
  approved. Merging and tagging are outside this pull request.
- Toolchain: Node.js v24.23.0, npm 12.2.3, Docker 29.1.3, Compose 2.40.3, PostgreSQL 18.1,
  Playwright 1.66.1, bundled `fa` (pi CLI) 0.4.0.
- Host: Linux x86_64, 2 vCPU, 7.7 GiB RAM, Ubuntu 24.04 userland.

## What changed since 0.1.0-rc.3

- #40 refined the Ant Design interface into an admin dashboard shell (desktop sidebar, mobile
  drawer, breadcrumbs, account menu and dashboard panels).
- #42 fixed the fresh-volume support directory so the unprivileged ops service can write an
  owner-only support bundle.
- #44 improved story-scaffold guidance and gate failure messages for vague or scaffold-mismatched
  stories.
- #43's pinned `fa` CLI in the worker image and its packaged live-acceptance record are included in
  the reviewed main line this candidate is cut from.
- Every workspace version and `@orbit/*` range is `0.1.0-rc.4`; `CHANGELOG.md` and
  `docs/releases/v0.1.0-rc.4.md` list the delta since the 0.1.0-rc.3 candidate source commit
  (`8c8d436`).
- The Compose images, desktop AppImage/deb, source archive, manifest, checksums and release notes
  were rebuilt from this revision, so the desktop backend and web resources contain the same
  dashboard UI as the Compose stack.

## Versioning, changelog and notes

- `npm run release:prepare -- --since 8c8d436` resolved `0.1.0-rc.4` from the package base version,
  updated every workspace version and `@orbit/*` range, prepended a conventional-commit entry to
  `CHANGELOG.md` and wrote `docs/releases/v0.1.0-rc.4.md`.
- `npm run release:manifest` writes a deterministic `MANIFEST.json`, `SHA256SUMS` and
  `release-notes.md` from the real artifact hashes. The notes are reproduced from the same git
  history and manifest (sorted sections and artifacts; no timestamps beyond the release date).
- `CHANGELOG.md` is Prettier-clean. The #44 commit subject was not conventional, so the generated
  entry lands under "Other"; the change itself is the story/gate guidance documented above.

## Artifacts and checksums

The bundle contains `compose.yaml`, `compose.release.yaml`, `.env.example`,
`orbit-source-0.1.0-rc.4.tar.gz`, `orbit-images-0.1.0-rc.4.tar`,
`Orbit-0.1.0-rc.4-x86_64.AppImage`, `Orbit-0.1.0-rc.4-amd64.deb`, `MANIFEST.json`, `SHA256SUMS`
and `release-notes.md`. `SHA256SUMS` is the authoritative hash list (verify with
`sha256sum -c SHA256SUMS`); `MANIFEST.json` additionally records sizes, image ids and Git
provenance. The values are intentionally not copied into this document so it cannot drift from the
final manifest.

Container images in the archive (also recorded in `MANIFEST.json`):

| Service  | Reference                 | Image id                                                                  |
| -------- | ------------------------- | ------------------------------------------------------------------------- |
| app      | `orbit-app:0.1.0-rc.4`    | `sha256:34f4e135b72d9bbb1abc8e6a60f4bf87e6c3f6fa71ff4f364f67b77386f822d1` |
| worker   | `orbit-worker:0.1.0-rc.4` | `sha256:6b46ad20b3827b0df0462aee778c1e73e47ab6e0e060b51c608be369267d4869` |
| ops      | `orbit-ops:0.1.0-rc.4`    | `sha256:8b405659c493eea06c6092a7c5dc2f10dec5c47244ea26e8a72b835ccda57da6` |
| web      | `orbit-web:0.1.0-rc.4`    | `sha256:914d6ad7cc7c79a52440fe3606b0af9431cf1bbb3fc524c1d8e04fb1551f1c63` |
| postgres | `postgres:18.1-alpine`    | `sha256:04468c397044e22f2311a8fd8e5ddb478ab686b67634da068b9bd4b2d2eb3252` |

`compose.release.yaml` pins every service to those references with `pull_policy: never`; the
installation uses `--no-build`, so a missing or different image fails instead of being built or
pulled. The worker image is the one that carries the pinned `fa` CLI, and the drill runs its
preflight inside the installed release.

## Verification

All commands below ran in this environment against the 0.1.0-rc.4 images; the browser, acceptance,
performance and release-evidence runs used an artifact deployment
(`docker compose -f compose.yaml -f compose.release.yaml up --no-build`) with the image ids above.

| Check                                                 | Command                                                                                     | Result                                                                                                                                                                                                            |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Full local gate                                       | `npm run verify`                                                                            | **PASS**: typecheck, lint (0 errors, 3 pre-existing React hook warnings), format, unit 17 files/129, contract 5/36, fuzz 3/6, property 3/13, coverage 86.82% statements, mutation 99.15%, audit (0 high/critical) |
| Coverage                                              | `npm run test:coverage`                                                                     | 86.82% statements, 90.82% lines, 77.15% branches, 84.36% functions                                                                                                                                                |
| Mutation (merge core)                                 | `npm run test:mutation`                                                                     | 99.15% (116 killed, 1 survived) against the 80% break threshold                                                                                                                                                   |
| Dependency audit                                      | `npm run audit`                                                                             | 0 high/critical; 12 moderate dev-tool advisories (`RR-4`)                                                                                                                                                         |
| Smoke on the artifact deployment                      | `npm run test:smoke`                                                                        | **PASS**: postgres/api/worker/web healthy, migrate 0, worker `fa` preflight 7/7, readiness `{"status":"ready","database":"connected"}`, web 200                                                                   |
| Acceptance on the artifact deployment                 | `npm run test:acceptance`                                                                   | **PASS**: run `65b709be-…`, dispatch → gates/review → approval → merge, 6 audited transitions                                                                                                                     |
| Performance / SLO                                     | `npm run test:performance`                                                                  | **PASS**: p95 upper bound 178 ms (limit 300), error rate 0.00% (limit 1%), 1320.6 req/s over 13,206 requests                                                                                                      |
| Browser workflow, dashboard, styling, stored-XSS, axe | `npm run test:ui`                                                                           | **PASS**: 10 tests on Chromium desktop + Pixel 7, 2 opt-in screenshot tests skipped; drawer/focus, computed Ant Design styles with no CSP violations, inert stored content and axe all pass                       |
| Security suite                                        | `npm run test:security`                                                                     | **PASS**: 6 files / 21 tests (authorization matrix, merge authorization, ingress, SQL injection, XSS, credential boundary)                                                                                        |
| Production HTTPS ingress                              | `npm run verify:production-profile`; `npm run verify:production-smoke`                      | **PASS**: one loopback TLS ingress, HSTS/nosniff/CSP, Secure/HttpOnly/SameSite=Strict cookie, plain HTTP unpublished, Ant Design styled in Chromium without CSP violations                                        |
| Desktop packaged contents                             | `npm run verify:desktop:artifact`                                                           | **PASS**: 1135 app files, 11 resource files, 1345 deb entries, no secrets/sources/user data                                                                                                                       |
| Desktop headless workflow/recovery                    | `node scripts/desktop-smoke.mjs --bundled --recovery`                                       | **PASS**: full fake-agent workflow, idempotent dispatch, approval/merge, upgrade restart, forced-crash recovery                                                                                                   |
| Desktop Electron window                               | `xvfb-run -a env ORBIT_DESKTOP_WINDOW_WORKFLOW=1 node scripts/desktop-window-smoke.mjs`     | **PASS**: first run + upgrade, renderer isolation, workflow, graceful quit, no orphan PostgreSQL                                                                                                                  |
| Packaged AppImage window workflow                     | extracted AppImage + `desktop-window-smoke.mjs` under `xvfb`                                | **PASS**: same workflow, isolation, restart and graceful quit against the packaged AppImage                                                                                                                       |
| Non-root support bundle                               | `docker compose --profile ops run --rm ops npm run ops:support-bundle` on a fresh volume    | **PASS**: written as uid 1000, directory 0700, file 0600, format `orbit-support-bundle` v1, 0 deployment credential values present                                                                                |
| Backup / verify / restore / upgrade                   | `npm run release:drill -- --restore --upgrade`                                              | **PASS** (11 steps, 113 s): checksums, provenance, pinned images, `up --no-build`, health/web, `fa` preflight, acceptance, backup+verify, upgrade, restore                                                        |
| Rollback within one version                           | `db:backup` → `db:verify-backup` → `db:upgrade` → `db:rollback --confirm` → restart + smoke | **PASS**: safety backup `…-pre-rollback-…`, database restored, 11 repositories restored, stack healthy and smoke 200 after restart                                                                                |
| Artifact bundle integrity                             | `npm run release:verify`                                                                    | **PASS at final HEAD**: 7 artifacts match `SHA256SUMS` and `MANIFEST.json`, and the manifest provenance equals HEAD; see `reports/release-verify.json`                                                            |

The manifest is regenerated after the last tracked commit, so the source archive matches the
documented revision; `reports/release-verify.json`, `reports/release-drill.json` and the
gitignored reports hold the exact results of the final runs.

### Fresh-host drill detail

`npm run release:drill -- --restore --upgrade` creates a clean temporary host directory containing
only the bundle, verifies `sha256sum -c SHA256SUMS` and the manifest provenance, loads the image
archive and compares every image id with the manifest, starts Compose with the release overlay and
`--no-build`, runs an API acceptance, backs up and verifies the database, upgrades, restores it and
proves the acceptance project survived, then tears everything down. Its report is
`reports/release-drill.json`.

Recorded drill run: acceptance run `26076cfd-…` reached `QUEUED → TESTING → AWAITING_APPROVAL`,
the pre-approval merge was denied with HTTP 409, the approved commit `3dccb899…` merged as
`4b1e1d0e…`; `db:backup` + `db:verify-backup` + `ops:status` were verified with 0 alerts;
`db:upgrade` reported a compatible schema and `db:restore --replace` kept the acceptance project
present.

**This is a same-host clean-directory drill with isolated containers and volumes, not a fresh
physical host.** The desktop window checks ran under `xvfb` in a VM, not on a physical desktop.

## Real `fa` acceptance (separate from the fake-agent gate)

Recorded on the 0.1.0-rc.4 packaged Compose deployment (worker image above, bundled `fa` 0.4.0),
using the user-approved `opencode-go/subq-savant-1.4-free` model:

- Run `b9e0b99b-21e6-4d45-97ca-4505c938fa56` **passed** in 83.6 s: `QUEUED → RUNNING → TESTING
→ AWAITING_APPROVAL`, gates `security`+`tests` passed, independent review approved, the
  pre-approval merge was denied with 409, human approval was recorded, and the merge completed as
  `c1b7a6f5…` with 6 audited transitions. The reviewed diff was 1139 bytes, SHA-256
  `41b81394…`.
- Redacted report: `reports/live-fa-acceptance-packaged-rc4.json` (gitignored; ids, statuses,
  gate/reviewer names and hashes only).
- The credential was the existing `fa` OAuth access credential, read in-process and exported as
  `OPENCODE_API_KEY` to the worker environment only (`ORBIT_FA_CREDENTIAL_ENV=OPENCODE_API_KEY`).
  It was never argv, never printed, never committed and never mounted. The host auth file,
  `HOME` and `PI_CODING_AGENT_DIR` were not forwarded to the agent child, and no unredacted agent
  output was retained.

This addresses the packaged Free-model path of `RR-7`. It is one provider interaction, not a
quota, cost or concurrent-agent-load study.

## Blocking issues and milestone

- #40, #42, #43 and #44 are merged and are the basis of this candidate.
- #49 closes with this pull request; #29 (go-live rehearsal and go/no-go decision) consumes it.
- No stable release, tag or go-live claim is made here.

## Rollback

`docs/release-runbook.md` §9 documents the procedure: stop the application, `db:rollback` to the
pre-upgrade backup when a migration ran, `docker load` the previous image archive, restart with
`--no-build`, and re-run smoke. The rollback half was rehearsed on this candidate within one
version (safety backup, database restore, 11 repositories, restart and smoke). A rollback across
two published releases has **not** been exercised because no earlier release tag or published
bundle exists. The tooling fails closed with `DATABASE_SCHEMA_INCOMPATIBLE` when an older app meets
a newer schema.

## Residual risks

- **RR-7 (partially addressed)** – Packaged live `fa` acceptance is recorded for one Free model;
  other providers, paid quota/cost behavior and concurrent agent load remain unproven.
- **No artifact signing** – No signing credential is configured. The bundle is protected by
  SHA-256 checksums, recorded image ids and source provenance, not a cryptographic signature or
  attestation. No signature is invented.
- **No physical fresh host** – Installation was drilled in a clean directory with isolated
  containers on this host; a clean physical machine is still a manual checklist item.
- **No physical desktop** – The AppImage workflow ran under `xvfb`; the deb was inspected but not
  window-tested in this run.
- **RR-4** – 12 moderate dev-tool advisories remain; none is high/critical and none ships in the
  runtime images.
- **RR-8** – No moderated usability session; automated browser and axe checks are the proxy.
- **No prior release** – There is no published release to roll back to, and the cross-version
  upgrade path is covered by the one-version drills rather than a two-release comparison.
- **Unit duration** – The unit suite passes all 129 tests, but took 16.96 s during the full gate on
  this 2 vCPU host while container stacks were running; the 10 s target is environment-dependent.
- **Per-build bytes** – Desktop installers and image archives are not guaranteed byte-identical
  between builds (embedded timestamps); each build publishes its own checksums, while the inspected
  contents and image ids are deterministic.

## Deferred non-blocking work

1. Configure a signing identity (cosign/minisign/GPG) and add signature verification to
   `release.yml` and the runbook.
2. Execute the runbook on a clean physical host and on a physical desktop (deb + AppImage).
3. Broaden live `fa` acceptance to other providers and concurrent agent load.
4. Re-run the upgrade drill against a previous release once one exists, and exercise a real
   two-version rollback.
5. Add `desktopName`/`linux.syncDesktopName` and an application icon to silence the
   electron-builder warnings.
