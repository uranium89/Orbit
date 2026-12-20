# Operations runbook: backup, restore, upgrade and rollback

This runbook covers the supported self-hosted Orbit release (Compose on Linux, or the desktop app).
It is written for an operator with access to the deployment host, its `.env`, the PostgreSQL data
and the managed-repository volume.

Targets and evidence are separated on purpose: the RPO/RTO values below are recovery objectives,
not measured production guarantees. The automated drill results are recorded in
[`TEST_PLAN.md`](../TEST_PLAN.md) (issue #24). Detection, alerting, support bundles and incident
ownership are covered in [observability-runbook.md](./observability-runbook.md).

## Recovery objectives

| Scenario                      | RPO (maximum lost work) | RTO (target time to service) | How it is met                                                                                |
| ----------------------------- | ----------------------- | ---------------------------- | -------------------------------------------------------------------------------------------- |
| Routine scheduled backup      | 24 hours                | 60 minutes                   | Daily backup, 7-day retention, documented fresh-host restore.                                |
| Before an upgrade             | 0                       | 60 minutes                   | `db:upgrade` takes a pre-upgrade backup immediately before migrating.                        |
| Before a rollback             | 0                       | 60 minutes                   | `db:rollback` takes a safety backup of the current state before restoring the target backup. |
| Interrupted backup or restore | Last known-good backup  | 60 minutes                   | Backups are promoted atomically; restores stage and verify before swapping.                  |
| Desktop app (single user)     | 24 hours                | 30 minutes                   | Copy the `userData` data directory while Orbit is closed; see “Desktop” below.               |

RPO is only met if the operator actually schedules backups and copies them off the host. A backup
that stays on the same disk does not survive disk loss.

## What a backup contains

`db:backup` writes one directory under `ORBIT_BACKUP_ROOT` (Compose: the `backups` volume at
`/data/backups`):

```text
backup-<timestamp>-<random>/
  manifest.json                 # format/version, migrations, row counts, checksums (no secrets)
  database.dump                 # pg_dump custom format
  repositories/<project>.bundle # git bundle --all for each managed bare repository
```

Consistency model:

1. A repeatable-read transaction exports a PostgreSQL snapshot and records the applied migrations
   and row counts.
2. `pg_dump --snapshot=<exported>` dumps exactly that snapshot.
3. Git bundles are created after the dump. A repository can therefore contain newer objects than
   the database snapshot, but it cannot miss a commit the snapshot references.

The manifest contains no database URL, host, user, password, session token or agent output. The
dump itself necessarily contains password hashes, session hashes and user data: treat every backup
as sensitive, keep it owner-only (`0700`), and encrypt it at rest or in object storage. Never copy
`.env` or provider credentials into a backup.

## Disk capacity

Backup, restore and agent work check free disk space before writing:

- `--min-free-bytes` for backup and restore (default 512 MiB).
- `ORBIT_AGENT_MIN_FREE_BYTES` for the worker before it clones a repository or starts an agent
  (default 256 MiB).

If the check fails, the operation exits with `INSUFFICIENT_DISK_SPACE` before creating a partial
backup or workspace. Free space, or lower the reserve only after checking the actual dump size.

## Backup

Compose (the `ops` profile is never started by `docker compose up`):

```sh
# One-off backup, keep the 7 newest complete backups.
docker compose --profile ops run --rm ops npm run db:backup

# Keep 14 and label the directory (labels are sanitized).
docker compose --profile ops run --rm ops npm run db:backup -- --keep 14 --label weekly
```

Verify without restoring:

```sh
docker compose --profile ops run --rm ops npm run db:verify-backup -- --backup /data/backups/backup-...
```

Verification checks the manifest, file sizes, SHA-256 checksums and every Git bundle. It does not
prove the database dump is restorable; the restore drill does that.

Retention guidance:

- Keep at least 7 daily backups and all pre-upgrade/pre-rollback backups until the release is
  accepted.
- Keep at least one copy off the host (3-2-1: three copies, two media, one off-site).
- Pruning only runs after a new backup is complete and never deletes a directory without a valid
  manifest. Incomplete `.partial-*` directories are never promoted.

## Restore into a fresh host

Prerequisites: the same or a newer Orbit release, an empty target PostgreSQL database (or no
database at all), a fresh repository directory, and the backup directory copied from the old host.

1. Prepare the deployment without starting the application:

   ```sh
   docker compose up -d postgres
   ```

2. Restore. By default the target database must be empty; `--replace` is for rollback after the
   application is stopped.

   ```sh
   docker compose --profile ops run --rm ops npm run db:restore -- --backup /data/backups/backup-...
   ```

   The restore:
   - verifies checksums and Git bundles before writing;
   - restores the dump into a staging database;
   - compares migrations and row counts with the manifest;
   - rewrites `projects.repository_path` to the target repository root;
   - reads projects, stories, runs and evidence back through the application store;
   - clones each bundle into a staging directory, runs `git fsck --strict` and compares the `main`
     head with the manifest;
   - only then swaps the repositories and database, and keeps the previous database/repositories
     for manual recovery.

3. Start and verify the application:

   ```sh
   docker compose up -d
   docker compose ps -a
   npm run test:smoke
   ```

4. Capture evidence: `docker compose ps -a`, the smoke output, the `db:restore` JSON summary, the
   backup manifest (no secrets) and the restored `git fsck` result.

An interrupted restore leaves the old database and repositories in place, or in the explicit
`.orbit-rollback-*` directory inside the repository root. The backup directory itself is never
modified.

## Upgrade

1. Read the release notes and confirm the target release supports your current schema.
2. Stop new work (drain the worker) and let running runs finish or fail visibly.
3. Run:

   ```sh
   docker compose --profile ops run --rm ops npm run db:upgrade
   ```

   `db:upgrade` takes a labelled pre-upgrade backup, applies the versioned migrations, verifies the
   schema has no pending or unknown migrations, and reads the data back through the application.

4. Recreate the application containers, then run the smoke and release checks.

If a migration fails, do not edit `schema_migrations` by hand. Restore the pre-upgrade backup with
the rollback procedure and report the failing migration.

## Rollback

Rollback means restoring the pre-upgrade backup and then deploying the matching older release. It
is not a schema “downgrade” SQL script.

```sh
docker compose stop api worker
docker compose --profile ops run --rm ops npm run db:rollback -- --backup /data/backups/backup-... --confirm
docker compose up -d
```

Safety rules enforced by the tooling:

- The target backup must not contain migrations this application does not know; otherwise it exits
  with `ROLLBACK_SCHEMA_INCOMPATIBLE`.
- The current state is backed up first (`pre-rollback`), so a rollback is itself reversible.
- The restore uses staging and application/schema checks before replacing the database.
- Starting an older application against a newer schema fails closed with
  `DATABASE_SCHEMA_INCOMPATIBLE` instead of silently running.

## Desktop app

The desktop app keeps PostgreSQL, repositories and logs under Electron `userData`
(`data/postgres`, `data/repositories`, `logs`) and settings in `settings.json` (`runtime.json`
holds only the PIDs of the running children and is removed on quit). To back it up:

1. Quit Orbit completely.
2. Copy the whole `userData` directory to an encrypted location.
3. Keep the same directory layout when restoring; the app refuses invalid settings instead of
   regenerating them over an existing database.

Do not copy `settings.json` into shared storage: it contains the local admin password, session
secret and database password.

After a crash, the next start reclaims only processes whose command line matches this installation
and lets PostgreSQL recover from its WAL; see [`desktop-release.md`](./desktop-release.md) for
upgrade, checksum, port-conflict and recovery instructions.

## Failure behavior

| Symptom                                   | Meaning and action                                                                                   |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `INSUFFICIENT_DISK_SPACE`                 | Free space or lower the documented reserve after checking the dump size.                             |
| `BACKUP_CHECKSUM_MISMATCH`                | The backup is corrupt or was modified. Do not restore it; use an older verified backup.              |
| `RESTORE_TARGET_NOT_EMPTY`                | The target database already has tables. Use a fresh host, or stop the app and use `--replace`.       |
| `RESTORE_SCHEMA_INCOMPATIBLE`             | The backup is newer than the application. Deploy the matching release.                               |
| `ROLLBACK_SCHEMA_INCOMPATIBLE`            | The target backup is newer than this application; use the release that produced it.                  |
| `DATABASE_SCHEMA_INCOMPATIBLE` on startup | The database is newer than the application. Restore the matching backup or deploy the newer release. |
| A `.partial-*` backup directory remains   | An interrupted backup. It is never counted as a backup; inspect, then delete it.                     |

## Automated drill evidence

`tests/component/operations.spec.ts` runs against a real PostgreSQL 18.1 testcontainer and real bare
Git repositories. It covers:

- a complete backup and restore into a fresh database and repository directory, followed by
  application reads and `git fsck --strict`;
- an interrupted backup that leaves the last known-good backup untouched;
- a restore refusal into a non-empty database without `--replace`;
- an upgrade from the previous schema with data preserved, then a rollback to the pre-upgrade
  backup;
- a rollback target with a newer schema being refused.
