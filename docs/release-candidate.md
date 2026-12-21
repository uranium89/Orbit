# Release candidate: Orbit 0.1.0-rc.7

Status: **release candidate, not go-live**. No stable release has been published and no release
tag has been created. This report records what was built and checked for issue #63 (the candidate
after #61); the go/no-go decision remains issue #29.

- Date: 2026-12-21
- Candidate version: `0.1.0-rc.7` (next prerelease after `0.1.0-rc.6`; no `v*` release tags exist
  in the repository).
- Source: the final commit of the pull request that references #63, on top of the reviewed main
  merge `1230db3` (`Merge pull request #62 ... issue-61-separate-story-run-pages`).
  `MANIFEST.json` records the exact source commit and tree, and `npm run release:verify` fails
  unless they match HEAD.
- Release tag: none yet. `.github/workflows/release.yml` creates the prerelease for a
  `v0.1.0-rc.N` tag only after `ci-required` is green and the `release-candidate` environment is
  approved. Merging and tagging are outside this pull request.
- Toolchain: Node.js v24.23.0, npm 12.2.3, Docker 29.1.3, Compose 2.40.3, PostgreSQL 18.1,
  Playwright 1.66.1, bundled `fa` (pi CLI) 0.4.0.
- Host: Linux x86_64, 2 vCPU, 7.7 GiB RAM, Ubuntu 24.04 userland.

## What changed since 0.1.0-rc.6

- #61 split the project surface into three distinct pages: the project overview, the Stories page
  (`#/projects/:id/stories`) and the Runs page (`#/projects/:id/runs`), reachable from the
  sidebar/sheet, breadcrumbs, overview cards and direct URL (including refresh/bookmark).
- The #56 follow-up overflow fix (`af5f7c5`) and the #61 navigation-affordance test fix
  (`ac681e6`) are included in this source.
- #55 recorded the two-version rollback drill and the remaining go-live evidence gaps.
- Every workspace version and `@orbit/*` range is `0.1.0-rc.7`; `CHANGELOG.md` and
  `docs/releases/v0.1.0-rc.7.md` list the delta since the 0.1.0-rc.6 candidate source commit
  (`47effbc`).
- The Compose images, desktop AppImage/deb, source archive, manifest, checksums and release notes
  were rebuilt from this revision.

## Versioning, changelog and notes

- `npm run release:prepare -- --since 47effbc` resolved `0.1.0-rc.7` from the package base
  version, updated every workspace version and `@orbit/*` range, prepended a conventional-commit
  entry to `CHANGELOG.md` and wrote `docs/releases/v0.1.0-rc.7.md`.
- `npm run release:manifest` writes a deterministic `MANIFEST.json`, `SHA256SUMS` and
  `release-notes.md` from the real artifact hashes.
- `CHANGELOG.md` is Prettier-clean.

## Artifacts and checksums

The bundle contains `compose.yaml`, `compose.release.yaml`, `.env.example`,
`orbit-source-0.1.0-rc.7.tar.gz`, `orbit-images-0.1.0-rc.7.tar`,
`Orbit-0.1.0-rc.7-x86_64.AppImage`, `Orbit-0.1.0-rc.7-amd64.deb`, `MANIFEST.json`, `SHA256SUMS`
and `release-notes.md`. `SHA256SUMS` is the authoritative hash list (verify with
`sha256sum -c SHA256SUMS`); `MANIFEST.json` additionally records sizes, image ids and Git
provenance. The values are intentionally not copied into this document so it cannot drift from the
final manifest.

Container images in the archive (also recorded in `MANIFEST.json`):

| Service  | Reference                 |
| -------- | ------------------------- |
| app      | `orbit-app:0.1.0-rc.7`    |
| worker   | `orbit-worker:0.1.0-rc.7` |
| ops      | `orbit-ops:0.1.0-rc.7`    |
| web      | `orbit-web:0.1.0-rc.7`    |
| postgres | `postgres:18.1-alpine`    |

`compose.release.yaml` pins every service to those references with `pull_policy: never`; the
installation uses `--no-build`, so a missing or different image fails instead of being built or
pulled. The worker image is the one that carries the pinned `fa` CLI, and the drill runs its
preflight inside the installed release.

## Verification

Commands below ran in this environment against the 0.1.0-rc.7 artifacts. The browser, smoke,
acceptance and performance runs used the artifact deployment
(`docker compose -f compose.yaml -f compose.release.yaml up --no-build`, project `orbit-rc7`,
web on `127.0.0.1:18080` because another local stack holds 8080).

| Check                                                          | Command                                                                                 | Result                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Typecheck / lint / format                                      | `npm run typecheck`; `npm run lint`; `npm run format:check`                             | **PASS**: tsc clean, eslint clean (2 react-refresh warnings), Prettier clean                                                                                                                                                                                                                                                               |
| Unit + domain                                                  | `npm run test:unit`                                                                     | **PASS**: 18 files / 137 tests                                                                                                                                                                                                                                                                                                             |
| Contract (incl. `fa` adapter)                                  | `npm run test:contract`                                                                 | **PASS**                                                                                                                                                                                                                                                                                                                                   |
| Fuzz                                                           | `npm run test:fuzz`                                                                     | **PASS**                                                                                                                                                                                                                                                                                                                                   |
| Property                                                       | `npm run test:property`                                                                 | **PASS**                                                                                                                                                                                                                                                                                                                                   |
| Coverage (unit/desktop/contract/component/functional/security) | `npm run test:coverage`                                                                 | **PASS**                                                                                                                                                                                                                                                                                                                                   |
| Mutation (merge core)                                          | `npm run test:mutation`                                                                 | **PASS**: 99.15% (run-policy 100%, run-state 98.18%; break threshold 80%)                                                                                                                                                                                                                                                                  |
| Dependency audit                                               | `npm run audit`                                                                         | **PASS**: no high/critical advisory; 12 moderate (`RR-4`)                                                                                                                                                                                                                                                                                  |
| Smoke on the artifact deployment                               | `npm run test:smoke`                                                                    | **PASS**: postgres/api/worker/web healthy, migrate 0, worker `fa` preflight 7/7, readiness `{"status":"ready","database":"connected"}`, web 200                                                                                                                                                                                            |
| Acceptance on the artifact deployment                          | `npm run test:acceptance`                                                               | **PASS**: dispatch → gates/review → approval → merge, run `8dbc103e…`, merged `c3efc59d…`, 6 audited transitions                                                                                                                                                                                                                           |
| Release evidence                                               | `npm run verify:release`                                                                | **PASS**: ordered events, gates/review/diff, pre-approval merge denied (409), human approval, merge, and Git second-parent/ancestry/exact-diff checks                                                                                                                                                                                      |
| Performance / SLO                                              | `npm run test:performance`                                                              | **PASS**: p95 upper bound 184 ms (limit 300), error rate 0.00% (limit 1%), 1287.7 req/s                                                                                                                                                                                                                                                    |
| Browser workflow, dashboard, palette, styling, stored-XSS, axe | `npm run test:ui`                                                                       | **PASS**: 12 tests on Chromium desktop + Pixel 7 (three project pages via shell/overview/direct URL + refresh, breadcrumb, drawer/focus, Cmd/Ctrl+K palette, light/dark/system theme, computed Tailwind/Radix styles without CSP violations, inert stored content, no horizontal overflow, settled axe), 2 opt-in screenshot tests skipped |
| Production HTTPS ingress                                       | `npm run verify:production-profile`; `npm run verify:production-smoke`                  | **PASS**: one loopback TLS ingress, HSTS/nosniff/CSP, Secure/HttpOnly/SameSite=Strict cookie, plain HTTP unpublished, Tailwind styled in Chromium without CSP violations                                                                                                                                                                   |
| Desktop packaged contents                                      | `npm run verify:desktop:artifact`                                                       | **PASS**: 1135 app files, 11 resource files, 1345 deb entries, no secrets/sources/user data                                                                                                                                                                                                                                                |
| Desktop bundled workflow/recovery                              | `node scripts/desktop-smoke.mjs --bundled --recovery`                                   | **PASS**: full fake-agent workflow, idempotent dispatch, approval/merge, upgrade restart, forced-crash recovery                                                                                                                                                                                                                            |
| Desktop Electron window                                        | `xvfb-run -a env ORBIT_DESKTOP_WINDOW_WORKFLOW=1 node scripts/desktop-window-smoke.mjs` | **PASS**: first run + upgrade, renderer isolation, workflow, free-port choice, graceful quit, no orphan PostgreSQL                                                                                                                                                                                                                         |
| Packaged AppImage window workflow                              | extracted AppImage + `desktop-window-smoke.mjs` under `xvfb`                            | **PASS**: same workflow, isolation, restart and graceful quit against the packaged AppImage                                                                                                                                                                                                                                                |
| Non-root support bundle                                        | `docker compose ... --profile ops run --rm ops npm run ops:support-bundle`              | **PASS**: uid 1000, directory 0700, file 0600, format `orbit-support-bundle` v1, 0 deployment credential values present                                                                                                                                                                                                                    |
| Backup / verify / restore / upgrade                            | `npm run release:drill -- --restore --upgrade`                                          | **PASS**: checksums, provenance, pinned images, `up --no-build`, health/web, `fa` preflight, acceptance, backup+verify, upgrade, restore (see `reports/release-drill.json`)                                                                                                                                                                |
| Artifact bundle integrity                                      | `npm run release:verify`                                                                | **PASS at final HEAD**: the manifest artifacts match `SHA256SUMS` and `MANIFEST.json`, and the manifest provenance equals HEAD; see `reports/release-verify.json`                                                                                                                                                                          |

The manifest is regenerated after the last tracked commit, so the source archive matches the
documented revision; `reports/release-verify.json`, `reports/release-drill.json` and
`reports/performance.json` hold the exact results of the final runs.

### Packaged live `fa` acceptance

`npm run test:acceptance:live` ran against the packaged Compose deployment (`orbit-rc7`,
`http://127.0.0.1:18080`) with the bundled worker `fa` 0.4.0 and the user-approved
`opencode-go/subq-savant-1.4-free`:

- run `16b5153e-d3be-4027-8ef9-449948160eaf` **passed** in 79.2 s; redacted report
  `reports/live-fa-acceptance-packaged-rc7.json` (gitignored).
- Observed status sequence `QUEUED → RUNNING → AWAITING_APPROVAL`; audited transitions include
  `RUNNING → TESTING → AWAITING_APPROVAL`.
- Gates `security` + `tests` passed, independent review approved, pre-approval merge denied with
  409, human approval recorded, merged `9c654a18…`, 6 audited transitions, diff 2354 bytes /
  SHA-256 `6af4170a…`.

The run used the operator's stored OAuth access token, read into the process environment only:
never argv, never printed, never written to a tracked file or report, and never mounted into the
worker. The worker received it as `OPENCODE_API_KEY` by name (`ORBIT_FA_CREDENTIAL_ENV`), kept its
workspace-local `HOME`, and ran with `ORBIT_FA_OUTPUT_MODE=json`. No host `HOME`, auth file or
`PI_CODING_AGENT_DIR` was forwarded.

### Fresh-host drill detail

`npm run release:drill -- --restore --upgrade` creates a clean temporary host directory containing
only the bundle, verifies `sha256sum -c SHA256SUMS` and the manifest provenance, loads the image
archive and compares every image id with the manifest, starts Compose with the release overlay and
`--no-build`, runs an API acceptance, backs up and verifies the database, upgrades (schema
compatible), restores it and proves the acceptance project survived, then tears everything down.

**This is a same-host clean-directory drill with isolated containers and volumes, not a fresh
physical host.**

## Not run in this environment

- **Physical-host install, two-version rollback and code signing**: unchanged limitations from
  `docs/release-runbook.md`; the desktop artifacts are unsigned. The recorded two-version rollback
  drill is rc.5 → rc.6 → rc.5 (same migration set); a standalone rc.6 → rc.7 → rc.6 rollback was not
  repeated as its own run.
- **Required CI on the pull request**: the local suites above mirror it, but `ci-required` can only
  be green after the branch is pushed and the workflow runs. The PR is not merged here.

No stable release, GO claim or release tag is made by this candidate.
