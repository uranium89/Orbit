# Release candidate: Orbit 0.1.0-rc.2

Status: **release candidate, not go-live**. No stable release has been published and no release
tag has been created. This report records what was built and checked for issue #28; the go/no-go
decision is issue #29.

- Date: 2026-12-20
- Candidate version: `0.1.0-rc.2`
- Source commit of the artifact bundle: `5cabf1f437e1f242e9ec84cab7bfe28843bd2249` (tree
  `c2f26bf2e26b17515791ab60e192cc256fcb6a07` as recorded in the manifest)
- Release tag: none yet. `.github/workflows/release.yml` creates the prerelease for a
  `v0.1.0-rc.N` tag only after `ci-required` is green and the `release-candidate` environment is
  approved. Merging and tagging are outside this pull request.
- Toolchain: Node.js v24.23.0, npm 12.2.3, Docker 29.1.3, Compose 2.40.3, PostgreSQL 18.1.
- Host: Linux x86_64, 2 vCPU, 7.7 GiB RAM, Ubuntu 24.04 userland.

## Versioning, changelog and notes

- `npm run release:prepare` resolves the next version from the release tags (`vX.Y.Z[-pre]`) and
  the package base version, updates every workspace version and `@orbit/*` range, prepends a
  conventional-commit entry to `CHANGELOG.md` and writes `docs/releases/v<version>.md`.
- `npm run release:manifest` writes a deterministic `MANIFEST.json`, `SHA256SUMS` and
  `release-notes.md` from the real artifact hashes. The notes are reproduced byte-for-byte from the
  same git history and manifest (sorted sections and artifacts; no timestamps beyond the release
  date).
- `CHANGELOG.md` is Prettier-clean and the 0.1.0-rc.2 entry lists only the delta since the 0.1.0-rc.1
  candidate commit.

## Artifacts and checksums

`SHA256SUMS` covers every installable file (verify with `sha256sum -c SHA256SUMS`):

| Artifact                           | SHA-256                                                            |
| ---------------------------------- | ------------------------------------------------------------------ |
| `.env.example`                     | `bfe2f23529609e46630424f76be3bdbb1a337f7f7a39d9dbf9c6d2353f186806` |
| `Orbit-0.1.0-rc.2-amd64.deb`       | `2108360cf5b7eaa596a3e3b417eade4789f2548a2840cecf5341227829c67ecc` |
| `Orbit-0.1.0-rc.2-x86_64.AppImage` | `878ad226e5bf64242dc57a91d27a3e0a6beb8dd338dddb9f2ec7826834cc2e1d` |
| `compose.release.yaml`             | `02387a0da4a59028c950503858e0c80c9a72997cc1ccc4f05d5cc8f2e34b581f` |
| `compose.yaml`                     | `0a2330e93422c1c64bcaad929b2b33a6571995a6547ea9b2a962f756283c02ed` |
| `orbit-images-0.1.0-rc.2.tar`      | `c6a537abb1afef7d037317ec28db7252db435714e578ee485e5e95515e652717` |
| `orbit-source-0.1.0-rc.2.tar.gz`   | `1c297dfdb5f60a3bbaefa60e11841289c0c38610a395744b98737188fbd52426` |

Container images in the archive (also recorded in `MANIFEST.json`):

| Service  | Reference              | Image id                                                                  |
| -------- | ---------------------- | ------------------------------------------------------------------------- |
| app      | `orbit-app:0.1.0-rc.2` | `sha256:a0c750ad87c6ade18743c147bddc1edac96fafe6bc0f7105ac821f533ea57a4f` |
| ops      | `orbit-ops:0.1.0-rc.2` | `sha256:75c725e396567fa956867692eb4b4f13952c23daf5509c8a9f9c89ebc16f83c5` |
| web      | `orbit-web:0.1.0-rc.2` | `sha256:436fe2daf9d24bc821cccc407bef86192cc415640155222718513fb1921e2935` |
| postgres | `postgres:18.1-alpine` | `sha256:04468c397044e22f2311a8fd8e5ddb478ab686b67634da068b9bd4b2d2eb3252` |

`compose.release.yaml` pins every service to those references with `pull_policy: never`; the
installation uses `--no-build`, so a missing or different image fails instead of being built or
pulled. PostgreSQL is shipped as a pinned base image, not pulled on the host.

## Verification

| Check                                    | Command                                                      | Result                                                                                                                                                                       |
| ---------------------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Full local gate                          | `npm run verify`                                             | **PASS**: typecheck, lint (0 errors, 3 pre-existing React hook warnings), format, unit 14 files/114 tests, contract 5/35, fuzz 3/6, property 3/13, coverage, mutation, audit |
| Coverage                                 | `npm run test:coverage`                                      | 86.14% statements, 90.28% lines, 76.12% branches, 83.66% functions; `release.ts` 87.96% / 93.25% / 73.71% / 88.88%                                                           |
| Mutation (merge core)                    | `npm run test:mutation`                                      | 99.15% (116 killed, 1 survived) against the 80% break threshold                                                                                                              |
| Security suite                           | `npm run test:security`                                      | 6 files / 21 tests                                                                                                                                                           |
| Dependency audit                         | `npm run audit`                                              | 0 high/critical; 12 moderate dev-tool advisories (`RR-4`)                                                                                                                    |
| Artifact bundle integrity                | `npm run release:verify`                                     | **PASS**: 7 artifacts match `SHA256SUMS` and `MANIFEST.json`; provenance `5cabf1f437e1`                                                                                      |
| Fresh-host drill from artifacts          | `npm run release:drill -- --restore`                         | **PASS** (9 steps): checksums, provenance, pinned images, `up --no-build`, health/web, acceptance, backup+verify, restore                                                    |
| Acceptance on the artifact stack         | `npm run test:acceptance`                                    | **PASS**: dispatch → gates/review → approval → merge                                                                                                                         |
| Performance / SLO                        | `npm run test:performance`                                   | **PASS**: p95 upper bound 196 ms (limit 300), error rate 0.00% (limit 1%), 1604 req/s                                                                                        |
| Release evidence (events/gates/diff/Git) | `npm run verify:release`                                     | **PASS**: pre-approval merge denied, human approval, merged diff exactly equals the approved diff                                                                            |
| Browser workflow (desktop + Pixel 7)     | `npm run test:ui`                                            | **PASS**: 6 tests                                                                                                                                                            |
| Accessibility (axe, desktop + Pixel 7)   | `npm run test:a11y`                                          | **PASS**: 2 tests                                                                                                                                                            |
| Desktop packaged contents                | `node scripts/desktop-artifact.mjs`                          | **PASS**: 1135 app files, 11 resource files, deb 1345 entries, no secrets/sources/user data                                                                                  |
| Desktop packaged window workflow         | extracted AppImage + `desktop-window-smoke.mjs` under `xvfb` | **PASS**: login → project/story → dispatch → gates/review → approval → merge, renderer isolation, upgrade/restart, graceful quit                                             |
| Merge policy regression                  | `npx vitest run tests/domain/run-policy.spec.ts`             | **PASS** (part of the unit suite)                                                                                                                                            |

The browser, performance and release-evidence runs were executed against an artifact deployment
with the same image ids as this final bundle (`a0c750ad…`, `75c725e3…`, `436fe2da…`); only the
source archive and desktop installer bytes were rebuilt after the last script/documentation
commit. The final bundle's own drill (`--restore`) was re-run against the final manifest.

### Fresh-host drill detail

`reports/release-drill.json` records:

- A clean temporary host directory containing only the 11 bundle files; `.env` with generated
  credentials is `0600`, never printed and deleted afterwards.
- `sha256sum -c SHA256SUMS`: 7 files OK. Manifest provenance verified against the git commit and
  tree. All four image references loaded and their ids matched the manifest.
- `docker compose -f compose.yaml -f compose.release.yaml up --no-build -d`: postgres, migrate,
  api, worker and web; readiness `{"status":"ready","database":"connected"}`, web HTTP 200.
- Acceptance run `e2149107-b5a0-4988-b611-340bf421c92e`: statuses `QUEUED → TESTING →
AWAITING_APPROVAL`, idempotent dispatch replay, merge denied before approval (HTTP 409), approved
  commit `06d5203c…`, merged commit `c8533442…`.
- `db:backup` + `db:verify-backup` + `ops:status`: verified, 0 alerts. `db:restore --replace`: the
  acceptance project is present afterwards.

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

- #23–#27 (the dependencies of this issue) are closed.
- #28 closes with this pull request.
- Still open in the "Go Live: Self-Hosted Public Beta" milestone: #29 (go-live rehearsal and
  go/no-go decision) and #35 (UI redesign). Neither is claimed as done here.

## Rollback

`docs/release-runbook.md` §9 documents the procedure: stop the application, `db:rollback` to the
pre-upgrade backup when a migration ran, `docker load` the previous image archive, restart with
`--no-build`, and re-run smoke. The database restore half was rehearsed by the drill
(`db:restore --replace`); a rollback across two published releases was **not** exercised because
0.1.0-rc.2 is the first candidate and no earlier release exists. The tooling fails closed with
`DATABASE_SCHEMA_INCOMPATIBLE` when an older app meets a newer schema.

## Residual risks

- **RR-7** – Live `fa` model acceptance is not recorded; the fake agent and the `fa` argv contract
  are the only evidence. This blocks a stable release claim.
- **No artifact signing** – No signing credential is configured. The bundle is protected by
  SHA-256 checksums, recorded image ids and source provenance, not a cryptographic signature or
  attestation.
- **No physical fresh host** – Installation was drilled in a clean directory with isolated
  containers on this host; a clean physical machine is still a manual checklist item.
- **No physical desktop** – The AppImage workflow ran under `xvfb`; the deb was inspected but not
  window-tested in this run.
- **RR-4** – 12 moderate dev-tool advisories remain; none is high/critical and none ships in the
  runtime images.
- **RR-8** – No moderated usability session; automated browser and axe checks are the proxy.
- **First release** – There is no prior published release to roll back to, and the upgrade path
  from an older schema is covered by the issue #24 drills rather than re-run here.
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
5. Add `desktopName`/`linux.syncDesktopName` and an application icon to silence the electron-builder
   warnings (UI work, #35).
