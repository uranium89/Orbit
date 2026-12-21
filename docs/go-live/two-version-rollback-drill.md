# Two-version upgrade and rollback drill: 0.1.0-rc.5 -> 0.1.0-rc.6 -> 0.1.0-rc.5

Status: **PASS for the tested boundary** (2026-12-21). This drill exercised the supported
backup/upgrade/rollback procedure across two release candidates on an isolated Compose project.
It does **not** close the physical-host, physical-desktop, signing or usability gaps.

- Issue: [#55](https://github.com/uranium89/Orbit/issues/55), go/no-go [#29](https://github.com/uranium89/Orbit/issues/29).
- Environment: Linux x86_64, 2 vCPU, 7.7 GiB RAM, Ubuntu 24.04 userland. Node.js v24.23.0,
  npm 12.2.3, Docker 29.1.3, Compose 2.40.3, PostgreSQL 18.1.
- Versions: `0.1.0-rc.5` (source commit `cbd440e`) and `0.1.0-rc.6` (source commit `47effbc`).
- Isolation: Compose project `orbit-rb55`, HTTP port `18085`, dedicated volumes. The main working
  tree, its history and the running developer stack were not touched.

## Artifacts

The rc.6 bundle in `release/` was verified as downloaded. No rc.5 bundle was present on this host,
so the rc.5 images were rebuilt from the rc.5 source revision in a temporary worktree, using the
repository's own release tooling:

```sh
git worktree add --detach /tmp/orbit-rc5-src cbd440e
cd /tmp/orbit-rc5-src && npm run release:images
```

That produced the rc.5 app/worker/ops/web images and
`orbit-images-0.1.0-rc.5.tar` (SHA-256 `255c59d4...60a2`). The rc.6 bundle's `SHA256SUMS` and
manifest provenance were verified separately (see
[signing-status.md](./signing-status.md)). Recorded image ids (short):

| Service | rc.5         | rc.6         |
| ------- | ------------ | ------------ |
| app     | `6797899ddd` | `609d61a040` |
| worker  | `b770bc6b3f` | `8df5503088` |
| ops     | `1012191ed4` | `c9bc5f9187` |
| web     | `4c97211917` | `89382b251b` |

## Procedure actually run

The deployment directory held both release overlays plus a gitignored `.env` generated with
`openssl rand` (values never recorded or printed). `ORBIT_AGENT_MODE=fake` was used for the drill.

1. **Install and exercise rc.5.**

   ```sh
   export ORBIT_RELEASE_VERSION=0.1.0-rc.5
   docker compose -p orbit-rb55 --env-file .env \
     -f compose.rc5.yaml -f compose.release.rc5.yaml up --no-build -d
   node scripts/smoke.mjs                         # ORBIT_BASE_URL=http://127.0.0.1:18085
   node scripts/acceptance.mjs                    # login -> project/story -> dispatch -> gates/review
                                                 # -> human approval -> merge
   ```

   Acceptance run `01b37725-4005-4c5a-a484-bb4595b4b5bf` merged
   `c446354524a48e5fe778e7a29ca13ee905630551`. This created a real project, story, run, evidence,
   transitions and a managed bare Git repository.

2. **Capture the pre-upgrade state and back it up.**

   ```sh
   # psql: row counts, project rows, run statuses
   # api container: for each /data/repositories/*.git -> rev-parse main; fsck --strict
   docker compose -p orbit-rb55 --env-file .env \
     -f compose.rc5.yaml -f compose.release.rc5.yaml --profile ops \
     run --rm -T ops npm run db:backup -- --label pre-upgrade-rc55
   docker compose ... --profile ops run --rm -T ops npm run db:verify-backup \
     -- --backup /data/backups/backup-2026-12-21T05-45-12-829Z-pre-upgrade-rc55-362381
   ```

   Pre-upgrade state: 1 user, 1 project, 1 story, 1 run (`MERGED`), 6 transitions; repository
   `main` = `c446354...`, `git fsck --strict` OK. The verified backup contained all four migrations
   and one Git bundle.

3. **Upgrade to rc.6 with the application stopped.**

   ```sh
   docker compose ... stop api worker web          # rc.5 overlay
   export ORBIT_RELEASE_VERSION=0.1.0-rc.6          # rc.6 overlay
   docker compose ... --profile ops run --rm -T ops npm run db:upgrade
   docker compose ... up --no-build -d
   ```

   `db:upgrade` took its own pre-upgrade backup
   (`backup-2026-12-21T05-45-31-952Z-pre-upgrade-717243`), reported schema
   `001..004` and `compatibility: compatible`, and verified application reads. The rc.6 stack
   started with `migrate` exited 0.

4. **Verify rc.6 reads the rc.5 data and Git objects.** Application login + project/story/run reads
   succeeded, `smoke.mjs` passed (worker `fa` preflight 7/7, readiness `{"status":"ready",...}`), the
   row counts and run status were unchanged, `main` was still `c446354...`, and `git fsck --strict`
   was OK.

5. **Roll back with the supported procedure.**

   ```sh
   docker compose ... stop api worker web          # rc.6 overlay
   docker compose ... --profile ops run --rm -T ops npm run db:rollback \
     -- --backup /data/backups/backup-2026-12-21T05-45-12-829Z-pre-upgrade-rc55-362381 --confirm
   export ORBIT_RELEASE_VERSION=0.1.0-rc.5
   docker compose ... up --no-build -d             # rc.5 overlay
   ```

   `db:rollback` first wrote a safety backup
   (`backup-2026-12-21T05-46-18-655Z-pre-rollback-c17d40`), then restored the rc.5 pre-upgrade
   backup with `--replace`: database `orbit` (previous kept as `orbit_previous_20261221054619`) and
   1 repository. The post-rollback rc.5 stack started with `migrate` exited 0.

6. **Verify the rollback.** `smoke.mjs` passed again (worker preflight 7/7, readiness 200), the
   application read the same project/story/merged run, and the pre-upgrade vs post-rollback state
   diff was empty: identical row counts, run status and merged commit, `main` = `c446354...` and
   `git fsck --strict` OK.

7. **Clean up.** `docker compose down -v` removed the drill containers and volumes; the temporary
   worktree was removed with `git worktree remove`. The main working tree was never switched.

## Outcome

| Check                                                 | Result    |
| ----------------------------------------------------- | --------- |
| rc.5 install, smoke and full acceptance               | PASS      |
| Pre-upgrade backup + verification                     | PASS      |
| rc.6 upgrade (`db:upgrade`) and stack start           | PASS      |
| rc.6 reads rc.5 data                                  | PASS      |
| Git integrity after upgrade (`fsck --strict`, `main`) | PASS      |
| Rollback to rc.5 pre-upgrade backup (`db:rollback`)   | PASS      |
| rc.5 reads restored data                              | PASS      |
| Git integrity after rollback                          | PASS      |
| Pre-upgrade vs post-rollback state                    | identical |

## Tested boundary and remaining gap

- rc.5 and rc.6 have the **same** migration set (`git diff cbd440e..47effbc --
packages/database/migrations` is empty). This drill therefore proves the cross-version
  **application** rollback with a real pre-upgrade backup/restore, not a rollback across a
  **migration** boundary.
- The supported rollback is restore-based (backup + matching older release), never a SQL
  “downgrade”. Starting an older application against a newer schema is designed to fail closed with
  `DATABASE_SCHEMA_INCOMPATIBLE`; the refusal path is covered by
  `tests/component/operations.spec.ts` and [operations-runbook.md](../operations-runbook.md).
- A future release that adds a migration should repeat this drill with that migration present. The
  desktop app's two-version upgrade/rollback is also outside this drill.
- Physical-host installation, a physical desktop session, artifact signing and moderated usability
  remain open in [#55](https://github.com/uranium89/Orbit/issues/55).
