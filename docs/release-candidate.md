# Release candidate: Orbit 0.1.0-rc.3

Status: **release candidate, not go-live**. No stable release has been published and no release
tag has been created. This report records what was built and checked for issue #38 (refreshing the
candidate with the Ant Design interface from #35); the go/no-go decision is issue #29.

- Date: 2026-12-20
- Candidate version: `0.1.0-rc.3` (next prerelease after `0.1.0-rc.2`, which no tag was ever cut
  for; there are no `v*` release tags in the repository yet).
- Source: the final commit of the pull request that closes #38, on top of the reviewed main merge
  `f4ccf92` (`Merge pull request #37 ... issue-35-ant-design-redesign`). `MANIFEST.json` records the
  exact source commit and tree, and `npm run release:verify` fails unless they match HEAD.
- Release tag: none yet. `.github/workflows/release.yml` creates the prerelease for a
  `v0.1.0-rc.N` tag only after `ci-required` is green and the `release-candidate` environment is
  approved. Merging and tagging are outside this pull request.
- Toolchain: Node.js v24.23.0, npm 12.2.3, Docker 29.1.3, Compose 2.40.3, PostgreSQL 18.1,
  Playwright 1.66.1.
- Host: Linux x86_64, 2 vCPU, 7.7 GiB RAM, Ubuntu 24.04 userland.

## What changed since 0.1.0-rc.2

- #35 redesigned the web interface with Ant Design and #37 fixed the CSP so the runtime CSS-in-JS
  styles actually apply (scripts stay `'self'`; only `style-src` allows inline styles).
- Every workspace version and `@orbit/*` range is `0.1.0-rc.3`; `CHANGELOG.md` and
  `docs/releases/v0.1.0-rc.3.md` list the delta since the `0.1.0-rc.2` candidate commit.
- The Compose images, desktop AppImage/deb, source archive, manifest, checksums and release notes
  were rebuilt from that UI revision. The desktop backend and web resources therefore contain the
  same Ant Design UI as the Compose stack.

## Versioning, changelog and notes

- `npm run release:prepare` resolves the next version from the release tags (`vX.Y.Z[-pre]`) and
  the package base version, updates every workspace version and `@orbit/*` range, prepends a
  conventional-commit entry to `CHANGELOG.md` and writes `docs/releases/v<version>.md`.
- `npm run release:manifest` writes a deterministic `MANIFEST.json`, `SHA256SUMS` and
  `release-notes.md` from the real artifact hashes. The notes are reproduced byte-for-byte from the
  same git history and manifest (sorted sections and artifacts; no timestamps beyond the release
  date).
- `CHANGELOG.md` is Prettier-clean and the 0.1.0-rc.3 entry lists only the delta since the
  0.1.0-rc.2 candidate commit (`afa1012`).

## Artifacts and checksums

The bundle contains `compose.yaml`, `compose.release.yaml`, `.env.example`,
`orbit-source-0.1.0-rc.3.tar.gz`, `orbit-images-0.1.0-rc.3.tar`,
`Orbit-0.1.0-rc.3-x86_64.AppImage`, `Orbit-0.1.0-rc.3-amd64.deb`, `MANIFEST.json`, `SHA256SUMS`
and `release-notes.md`. `SHA256SUMS` is the authoritative hash list (verify with
`sha256sum -c SHA256SUMS`); `MANIFEST.json` additionally records sizes, image ids and Git
provenance. The values are intentionally not copied into this document so it cannot drift from the
final manifest.

Container images in the archive (also recorded in `MANIFEST.json`):

| Service  | Reference              | Image id                                                                  |
| -------- | ---------------------- | ------------------------------------------------------------------------- |
| app      | `orbit-app:0.1.0-rc.3` | `sha256:ba5f406fe4a79315cde5f6fd1c8babc21caebb3646155daff586aec044bc204f` |
| ops      | `orbit-ops:0.1.0-rc.3` | `sha256:16c9548147106db0fccc4b513814bbac0b0c003813f084f37db139fa41b565a0` |
| web      | `orbit-web:0.1.0-rc.3` | `sha256:54d1fd5492082ec5fb5f0cff38b2cf5d798f96f6514d137f75d36667aa58119c` |
| postgres | `postgres:18.1-alpine` | `sha256:04468c397044e22f2311a8fd8e5ddb478ab686b67634da068b9bd4b2d2eb3252` |

`compose.release.yaml` pins every service to those references with `pull_policy: never`; the
installation uses `--no-build`, so a missing or different image fails instead of being built or
pulled. PostgreSQL is shipped as a pinned base image, not pulled on the host.

## Verification

All commands below ran in this environment against the 0.1.0-rc.3 images; the browser, acceptance,
performance and release-evidence runs used an artifact deployment
(`docker compose -f compose.yaml -f compose.release.yaml up --no-build`) with the image ids above.

| Check                                    | Command                                                      | Result                                                                                                                                                                       |
| ---------------------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Full local gate                          | `npm run verify`                                             | **PASS**: typecheck, lint (0 errors, 3 pre-existing React hook warnings), format, unit 14 files/114 tests, contract 5/35, fuzz 3/6, property 3/13, coverage, mutation, audit |
| Coverage                                 | `npm run test:coverage`                                      | 86.14% statements, 90.28% lines, 76.12% branches, 83.66% functions                                                                                                           |
| Mutation (merge core)                    | `npm run test:mutation`                                      | 99.15% (116 killed, 1 survived) against the 80% break threshold                                                                                                              |
| Dependency audit                         | `npm run audit`                                              | 0 high/critical; 12 moderate dev-tool advisories (`RR-4`)                                                                                                                    |
| Smoke on the artifact deployment         | `npm run test:smoke`                                         | **PASS**: postgres/api/worker/web healthy, migrate 0, readiness `{"status":"ready","database":"connected"}`, web 200, session/project/story/dispatch/approval/merge/audit ok |
| Acceptance on the artifact deployment    | `npm run test:acceptance`                                    | **PASS**: dispatch → gates/review → approval → merge                                                                                                                         |
| Performance / SLO                        | `npm run test:performance`                                   | **PASS**: p95 upper bound 159 ms (limit 300), error rate 0.00% (limit 1%), 1660 req/s                                                                                        |
| Release evidence (events/gates/diff/Git) | `npm run verify:release`                                     | **PASS**: pre-approval merge denied (409), human approval, merged diff exactly equals the approved diff, branch head is the merge                                            |
| Browser workflow (desktop + Pixel 7)     | `npm run test:ui`                                            | **PASS**: 8 tests, 2 opt-in screenshot tests skipped (2.6 min)                                                                                                               |
| Styling / CSP regression                 | `tests/ui/styling.spec.ts` (in `npm run test:ui`)            | **PASS** on desktop and Pixel 7: computed Ant Design font, button color/radius/height and card padding; zero CSP console errors                                              |
| Accessibility (axe, desktop + Pixel 7)   | `npm run test:a11y`                                          | **PASS**: 2 tests                                                                                                                                                            |
| Production HTTPS ingress                 | `npm run verify:production-smoke`                            | **PASS**: readiness over TLS, HSTS/nosniff/CSP, Secure/HttpOnly/SameSite=Strict cookie, plain HTTP unpublished, Ant Design styled in Chromium without CSP violations         |
| Desktop packaged contents                | `node scripts/desktop-artifact.mjs`                          | **PASS**: 1135 app files, 11 resource files, deb 1345 entries, no secrets/sources/user data                                                                                  |
| Desktop packaged window workflow         | extracted AppImage + `desktop-window-smoke.mjs` under `xvfb` | **PASS**: login → project/story → dispatch → gates/review → approval → merge, renderer isolation, upgrade/restart, graceful quit                                             |
| Artifact bundle integrity                | `npm run release:verify`                                     | **PASS**: 7 artifacts match `SHA256SUMS` and `MANIFEST.json`, and the manifest provenance equals HEAD; see `reports/release-verify.json`                                     |
| Fresh-host drill from artifacts          | `npm run release:drill -- --restore`                         | **PASS** (9 steps, 85 s): checksums, provenance, pinned images, `up --no-build`, health/web, acceptance, backup+verify, restore; see `reports/release-drill.json`            |

The manifest is generated after the last tracked commit, so the source archive matches the
documented revision; `reports/release-verify.json` and `reports/release-drill.json` hold the
exact results of the final runs.

### Fresh-host drill detail

`npm run release:drill -- --restore` creates a clean temporary host directory containing only the
bundle, verifies `sha256sum -c SHA256SUMS` and the manifest provenance, loads the image archive and
compares every image id with the manifest, starts Compose with the release overlay and
`--no-build`, runs an API acceptance, backs up and verifies the database, restores it and proves
the acceptance project survived, then tears everything down. Its report is
`reports/release-drill.json`.

Recorded drill run: acceptance run `316826b2-8600-45f4-87bf-96444df571e0` reached
`QUEUED → TESTING → AWAITING_APPROVAL`, the pre-approval merge was denied with HTTP 409, the
approved commit `fcb6de8b…` merged as `a7ee28a7…`; `db:backup` + `db:verify-backup` +
`ops:status` were verified with 0 alerts; `db:restore --replace` kept the acceptance project
present.

**This is a same-host clean-directory drill with isolated containers and volumes, not a fresh
physical host.** The desktop window check ran under `xvfb` in a VM, not on a physical desktop.

## Real `fa` acceptance (not a live-model claim)

**Not run.** A live `fa` run needs provider credentials and an explicitly approved paid model
call; neither is available in this environment. The release gate uses the deterministic fake agent,
and no fake-agent result in this report is presented as live-model proof. Live acceptance remains
the release blocker `RR-7` and must be recorded separately with its credentials:

```sh
# With ORBIT_AGENT_MODE=fa, ORBIT_FA_MODEL, ORBIT_FA_CREDENTIAL_ENV and the provider key set:
npm run test:acceptance   # keep reports/acceptance.json plus the run's gates, review and exact diff
```

## Blocking issues and milestone

- #28 and #35 are merged and are the basis of this candidate.
- #38 closes with this pull request; #29 (go-live rehearsal and go/no-go decision) consumes it.
- No stable release, tag or go-live claim is made here.

## Rollback

`docs/release-runbook.md` §9 documents the procedure: stop the application, `db:rollback` to the
pre-upgrade backup when a migration ran, `docker load` the previous image archive, restart with
`--no-build`, and re-run smoke. The database restore half is rehearsed by the drill
(`db:restore --replace`); a rollback across two published releases has **not** been exercised
because no earlier release tag or published bundle exists. The tooling fails closed with
`DATABASE_SCHEMA_INCOMPATIBLE` when an older app meets a newer schema.

## Residual risks

- **RR-7** – Live `fa` model acceptance is not recorded; the fake agent and the `fa` argv contract
  are the only evidence. This blocks a stable release claim.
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
- **No prior release** – There is no published release to roll back to, and the upgrade path from
  an older schema is covered by the issue #24 drills rather than re-run here.
- **Per-build bytes** – Desktop installers and image archives are not guaranteed byte-identical
  between builds (embedded timestamps); each build publishes its own checksums, while the inspected
  contents and image ids are deterministic.

## Deferred non-blocking work

1. Configure a signing identity (cosign/minisign/GPG) and add signature verification to
   `release.yml` and the runbook.
2. Execute the runbook on a clean physical host and on a physical desktop (deb + AppImage).
3. Record the credentialed live `fa` acceptance run (`RR-7`).
4. Re-run the upgrade drill against a previous release once one exists, and exercise a real
   two-version rollback.
5. Add `desktopName`/`linux.syncDesktopName` and an application icon to silence the
   electron-builder warnings.
