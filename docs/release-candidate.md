# Release candidate: Orbit 0.1.0-rc.5

Status: **release candidate, not go-live**. No stable release has been published and no release
tag has been created. This report records what was built and checked for issue #53 (the final
candidate after #50); the go/no-go decision remains issue #29.

- Date: 2026-12-20
- Candidate version: `0.1.0-rc.5` (next prerelease after `0.1.0-rc.4`; no `v*` release tags exist
  in the repository).
- Source: the final commit of the pull request that closes #53, on top of the reviewed main merge
  `53c5341` (`Merge pull request #52 ... issue-50-shadcn-admin-ux`). `MANIFEST.json` records the
  exact source commit and tree, and `npm run release:verify` fails unless they match HEAD.
- Release tag: none yet. `.github/workflows/release.yml` creates the prerelease for a
  `v0.1.0-rc.N` tag only after `ci-required` is green and the `release-candidate` environment is
  approved. Merging and tagging are outside this pull request.
- Toolchain: Node.js v24.23.0, npm 12.2.3, Docker 29.1.3, Compose 2.40.3, PostgreSQL 18.1,
  Playwright 1.66.1, bundled `fa` (pi CLI) 0.4.0.
- Host: Linux x86_64, 2 vCPU, 7.7 GiB RAM, Ubuntu 24.04 userland.

## What changed since 0.1.0-rc.4

- #50 aligned the web/admin UX with the shadcn-admin reference (`a95b929`): grouped collapsible
  sidebar, compact header, Cmd/Ctrl+K command palette, light/dark/system theme, dashboard panels
  and a mobile drawer.
- #50's follow-up fix (`ce6577b`) made the a11y checks settle deterministically and made the
  desktop pick a port that is free on both loopback address families.
- Every workspace version and `@orbit/*` range is `0.1.0-rc.5`; `CHANGELOG.md` and
  `docs/releases/v0.1.0-rc.5.md` list the delta since the 0.1.0-rc.4 candidate source commit
  (`1ded5c9`).
- The Compose images, desktop AppImage/deb, source archive, manifest, checksums and release notes
  were rebuilt from this revision, so the desktop backend and web resources contain the same
  shadcn-admin-style UI as the Compose stack.

## Versioning, changelog and notes

- `npm run release:prepare -- --since 1ded5c9` resolved `0.1.0-rc.5` from the package base
  version, updated every workspace version and `@orbit/*` range, prepended a conventional-commit
  entry to `CHANGELOG.md` and wrote `docs/releases/v0.1.0-rc.5.md`.
- `npm run release:manifest` writes a deterministic `MANIFEST.json`, `SHA256SUMS` and
  `release-notes.md` from the real artifact hashes.
- `CHANGELOG.md` is Prettier-clean.

## Artifacts and checksums

The bundle contains `compose.yaml`, `compose.release.yaml`, `.env.example`,
`orbit-source-0.1.0-rc.5.tar.gz`, `orbit-images-0.1.0-rc.5.tar`,
`Orbit-0.1.0-rc.5-x86_64.AppImage`, `Orbit-0.1.0-rc.5-amd64.deb`, `MANIFEST.json`, `SHA256SUMS`
and `release-notes.md`. `SHA256SUMS` is the authoritative hash list (verify with
`sha256sum -c SHA256SUMS`); `MANIFEST.json` additionally records sizes, image ids and Git
provenance. The values are intentionally not copied into this document so it cannot drift from the
final manifest.

Container images in the archive (also recorded in `MANIFEST.json`):

| Service  | Reference                 | Image id                                                                  |
| -------- | ------------------------- | ------------------------------------------------------------------------- |
| app      | `orbit-app:0.1.0-rc.5`    | `sha256:6797899dddd4b759e9f51c107ef1d2d4d04f46b48804df83173a45f644475599` |
| worker   | `orbit-worker:0.1.0-rc.5` | `sha256:b770bc6b3f9a717f536e7300d9d28c87583e08501bf1d009f07f096f90995681` |
| ops      | `orbit-ops:0.1.0-rc.5`    | `sha256:1012191ed4f025eff31e49a92e0949f32b5613f1e5bac178d17556f567e6940e` |
| web      | `orbit-web:0.1.0-rc.5`    | `sha256:4c972119176d44ca260a3bea571fdfa12446f13870bdf11d110d4b93a3489169` |
| postgres | `postgres:18.1-alpine`    | `sha256:04468c397044e22f2311a8fd8e5ddb478ab686b67634da068b9bd4b2d2eb3252` |

`compose.release.yaml` pins every service to those references with `pull_policy: never`; the
installation uses `--no-build`, so a missing or different image fails instead of being built or
pulled. The worker image is the one that carries the pinned `fa` CLI, and the drill runs its
preflight inside the installed release.

## Verification

Commands below ran in this environment against the 0.1.0-rc.5 artifacts. The browser, smoke,
acceptance and performance runs used the artifact deployment
(`docker compose -f compose.yaml -f compose.release.yaml up --no-build`, project `orbit-rc5`,
web on `127.0.0.1:18080` because another local stack holds 8080).

| Check                                                          | Command                                                                                           | Result                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Typecheck / lint / format                                      | `npm run typecheck`; `npm run lint`; `npm run format:check`                                       | **PASS**: tsc clean, eslint clean, Prettier clean                                                                                                                                                                                                                                                                                           |
| Unit + domain                                                  | `npm run test:unit`                                                                               | **PASS**: 17 files / 129 tests                                                                                                                                                                                                                                                                                                              |
| Contract (incl. `fa` adapter)                                  | `npm run test:contract`                                                                           | **PASS**: 5 files / 36 tests                                                                                                                                                                                                                                                                                                                |
| Fuzz                                                           | `npm run test:fuzz`                                                                               | **PASS**: 3 files / 6 tests                                                                                                                                                                                                                                                                                                                 |
| Property                                                       | `npm run test:property`                                                                           | **PASS**: 3 files / 13 tests                                                                                                                                                                                                                                                                                                                |
| Coverage (unit/desktop/contract/component/functional/security) | `npm run test:coverage`                                                                           | **PASS**: 86.83% statements, 76.98% branches, 84.77% functions, 90.84% lines                                                                                                                                                                                                                                                                |
| Smoke on the artifact deployment                               | `npm run test:smoke`                                                                              | **PASS**: postgres/api/worker/web healthy, migrate 0, worker `fa` preflight 7/7, readiness `{"status":"ready","database":"connected"}`, web 200                                                                                                                                                                                             |
| Acceptance on the artifact deployment                          | `npm run test:acceptance`                                                                         | **PASS**: dispatch → gates/review → approval → merge, 6 audited transitions, merged commit `f63e4ca6…`                                                                                                                                                                                                                                      |
| Packaged live `fa` acceptance                                  | `npm run test:acceptance:live` on the rc.5 release overlay                                        | **PASS**: bundled worker `fa` 0.4.0 with `opencode-go/subq-savant-1.4-free`, run `40a94401-60f6-4fa0-97bf-148d9db23710` in 57.3 s: gates `security`+`tests` passed, independent review approved, pre-approval merge denied (409), human approval recorded, merged `b45ad485…`, 6 audited transitions, diff 1822 bytes / SHA-256 `5b37fabb…` |
| Performance / SLO                                              | `npm run test:performance`                                                                        | **PASS**: p95 upper bound 210 ms (limit 300), error rate 0.00% (limit 1%), 1262.9 req/s                                                                                                                                                                                                                                                     |
| Browser workflow, dashboard, palette, styling, stored-XSS, axe | `npm run test:ui`                                                                                 | **PASS**: 12 tests on Chromium desktop + Pixel 7 (drawer/focus, Cmd/Ctrl+K palette, light/dark/system theme, computed Ant Design styles without CSP violations, inert stored content, settled axe), 2 opt-in screenshot tests skipped                                                                                                       |
| Production HTTPS ingress                                       | `npm run verify:production-profile`; `npm run verify:production-smoke`                            | **PASS**: one loopback TLS ingress, HSTS/nosniff/CSP, Secure/HttpOnly/SameSite=Strict cookie, plain HTTP unpublished, Ant Design styled in Chromium without CSP violations                                                                                                                                                                  |
| Desktop packaged contents                                      | `npm run verify:desktop:artifact`                                                                 | **PASS**: 1135 app files, 11 resource files, 1345 deb entries, no secrets/sources/user data                                                                                                                                                                                                                                                 |
| Desktop bundled workflow/recovery                              | `node scripts/desktop-smoke.mjs --bundled --recovery`                                             | **PASS**: full fake-agent workflow, idempotent dispatch, approval/merge, upgrade restart, forced-crash recovery                                                                                                                                                                                                                             |
| Desktop Electron window                                        | `xvfb-run -a env ORBIT_DESKTOP_WINDOW_WORKFLOW=1 node scripts/desktop-window-smoke.mjs`           | **PASS**: first run + upgrade, renderer isolation, workflow, dual-family free-port choice, graceful quit, no orphan PostgreSQL                                                                                                                                                                                                              |
| Packaged AppImage window workflow                              | extracted AppImage + `desktop-window-smoke.mjs` under `xvfb`                                      | **PASS**: same workflow, isolation, restart and graceful quit against the packaged AppImage                                                                                                                                                                                                                                                 |
| Non-root support bundle                                        | `docker run --rm -v <fresh volume>:/data/support orbit-ops:0.1.0-rc.5 npm run ops:support-bundle` | **PASS**: written as uid 1000, directory 0700, file 0600, format `orbit-support-bundle` v1, 0 deployment credential values present                                                                                                                                                                                                          |
| Backup / verify / restore / upgrade                            | `npm run release:drill -- --restore --upgrade`                                                    | **PASS**: checksums, provenance, pinned images, `up --no-build`, health/web, `fa` preflight, acceptance, backup+verify, upgrade, restore (`reports/release-drill.json`)                                                                                                                                                                     |
| Artifact bundle integrity                                      | `npm run release:verify`                                                                          | **PASS at final HEAD**: 7 artifacts match `SHA256SUMS` and `MANIFEST.json`, and the manifest provenance equals HEAD; see `reports/release-verify.json`                                                                                                                                                                                      |

The manifest is regenerated after the last tracked commit, so the source archive matches the
documented revision; `reports/release-verify.json` and `reports/release-drill.json` hold the exact
results of the final runs.

The packaged live `fa` run used the operator's stored OAuth access token, read into the process
environment only: never argv, never printed, never written to a tracked file or report, and never
mounted into the worker. The worker received it as `OPENCODE_API_KEY` by name
(`ORBIT_FA_CREDENTIAL_ENV`), kept its workspace-local `HOME`, and ran with
`ORBIT_FA_OUTPUT_MODE=json` and `ORBIT_RUN_TIMEOUT_MS=300000`. The redacted report is
`reports/live-fa-acceptance-packaged-rc5.json` (gitignored); it is a separate run from the rc.4
acceptance `b9e0b99b…`.

### Fresh-host drill detail

`npm run release:drill -- --restore --upgrade` creates a clean temporary host directory containing
only the bundle, verifies `sha256sum -c SHA256SUMS` and the manifest provenance, loads the image
archive and compares every image id with the manifest, starts Compose with the release overlay and
`--no-build`, runs an API acceptance, backs up and verifies the database, upgrades, restores it and
proves the acceptance project survived, then tears everything down.

**This is a same-host clean-directory drill with isolated containers and volumes, not a fresh
physical host.**

## Not run in this environment

- **Rollback drill as a separate run**: not repeated standalone; the drill above covered
  upgrade and restore of the previous database state.
- **Mutation testing** (`npm run test:mutation`) and the aggregate `npm run verify`: not run
  locally in this session; the required CI workflow runs them on the pull request. `npm run audit`
  is part of that gate.
- **Physical-host install, two-version rollback and code signing**: unchanged limitations from
  `docs/release-runbook.md`; the desktop artifacts are unsigned.

No stable release, GO claim or release tag is made by this candidate.
