# Observability, support and incident response

This runbook covers the supported self-hosted Orbit beta (Compose on Linux, or the desktop app). It
defines what the operator can see, what is considered healthy, how to collect evidence safely, and
who owns the response. Backup/restore/upgrade procedures stay in
[operations-runbook.md](./operations-runbook.md); release steps stay in
[release-runbook.md](./release-runbook.md).

No external SaaS, hosted logging or managed monitoring is required. All signals are local: health
endpoints, structured JSON logs, PostgreSQL state and the operator CLI.

## Ownership and scope

| Role               | Owner in the controlled beta                                          |
| ------------------ | --------------------------------------------------------------------- |
| Incident commander | The deployment operator (on-call for their own installation)          |
| Escalation         | Orbit maintainers through the repository issue tracker                |
| Recovery authority | The operator; a restore or rollback follows operations-runbook.md     |
| Security contact   | Operator, escalating privately to the maintainers for a vulnerability |

The beta has no 24/7 vendor on-call. Support limits are part of the SLO table below, not an implied
enterprise SLA.

## Signals and commands

| Signal                 | Command or surface                                                   | What it proves                                                              |
| ---------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| API liveness           | `GET /health/live`                                                   | The HTTP process is alive; no database dependency.                          |
| API/worker readiness   | `GET /health/ready` (worker internal port 3001)                      | The process can `SELECT 1` from PostgreSQL.                                 |
| Queue/worker/run state | `npm run ops:status`                                                 | Status counts, oldest queued age, expired leases, retries, recent failures. |
| Alert evaluation       | `npm run ops:alerts`                                                 | Codes/severities using the thresholds below; exit 2 on critical.            |
| Support bundle         | `npm run ops:support-bundle -- --output <dir>`                       | A redacted JSON snapshot for support.                                       |
| Structured logs        | `docker compose logs api worker`                                     | One JSON object per line for API and worker events.                         |
| Service state          | `docker compose ps -a`                                               | Health and restart state of every container.                                |
| Disk                   | `df -h`, plus the `disk` section of `ops:status`                     | Free space before a write fails.                                            |
| Backup state           | `npm run db:verify-backup -- --backup <dir>` and the backup manifest | The last backup is complete and checksummed.                                |

Run the operator commands through the `ops` profile (it has no published port):

```sh
docker compose --profile ops run --rm ops npm run ops:status
docker compose --profile ops run --rm ops npm run ops:alerts
docker compose --profile ops run --rm ops npm run ops:support-bundle
```

The ops image pre-creates `/data/support` as `node`-owned and `0700`, so a fresh `support` volume
is writable by the unprivileged ops user and the command above needs neither `--user root` nor a
host `chown`. Only a support volume created by an older image (or a host-managed directory with
wrong ownership) needs a one-time repair; do not run the bundle itself as root:

```sh
docker compose --profile ops run --rm --user root ops sh -c 'chown node:node /data/support && chmod 0700 /data/support'
```

This is the F1 finding of the issue #29 rehearsal, fixed for fresh installs by issue #42.

On a host-managed deployment, set `DATABASE_URL` and optionally `ORBIT_REPOSITORY_ROOT`,
`ORBIT_BACKUP_ROOT`, `ORBIT_SUPPORT_DIR` and `ORBIT_DISK_PATHS`, then use the same npm scripts.

### Support bundle contents

The bundle is built from an explicit allowlist:

- format/version, generation time and application version;
- database reachability, latency and a redacted error;
- applied/available migrations and schema compatibility;
- queue counts, oldest queued age, expired leases, retries, exhausted attempts, active workers and
  recent failures by category;
- the last 50 failed runs: run id, failure category, retryable flag, redacted message, timestamp;
- lease owners and their active run counts;
- disk path, free bytes and a redacted error;
- repository **count** only, and backup **count**/latest timestamp;
- configuration summary: deployment profile, agent mode/output mode, credential **names**, and
  cookie/TLS booleans.

It never contains repository contents, diffs, story text, agent output, session cookies, session
tokens, provider credential values, password hashes or the database URL. Every string is redacted
again, and full connection strings are removed. Files are written as `0600` inside a `0700`
directory. Treat the bundle as internal operational data anyway: it contains run ids and host paths.

## SLOs for the controlled self-hosted beta

These targets are measured per installation and calendar month. Planned maintenance is excluded up
to 4 hours per month when announced in advance.

| SLO                    | Target                                                              | Measurement                                                           |
| ---------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------- |
| API availability       | 99.5% of minutes `/health/ready` returns 200                        | Compose health checks or an external local probe                      |
| Queue freshness        | 95% of queued runs claimed within 15 minutes; p95 age < 15 min      | `ops:status` `oldestQueuedSeconds`, `run_transitions`                 |
| Run convergence        | 90% of runs reach a terminal or `AWAITING_APPROVAL` state in 24h    | `runs.status`, `run_transitions`                                      |
| Backup recoverability  | RPO 24h, RTO 60 min (0 for pre-upgrade backups)                     | `operations-runbook.md`, restore drill                                |
| Support response       | Bundle within 10 minutes of request; first reply in 2 business days | Operator records                                                      |
| Diagnostics redaction  | 100% of released bundles contain no credential value                | Redaction tests plus operator inspection before sharing               |
| Merge safety invariant | 100% of merges have explicit human approval                         | `tests/domain/run-policy.spec.ts` (not an SLO that may be traded off) |

## Alert thresholds

The defaults below live in `DEFAULT_OBSERVABILITY_THRESHOLDS` and drive `ops:alerts`.

| Alert                   | Severity | Threshold                                        | Operator meaning                                                       |
| ----------------------- | -------- | ------------------------------------------------ | ---------------------------------------------------------------------- |
| `DATABASE_UNAVAILABLE`  | critical | readiness `SELECT 1` fails                       | No run can be claimed; health checks fail.                             |
| `DATABASE_SLOW`         | warning  | readiness latency > 1000 ms                      | Contention or host pressure; act before leases expire.                 |
| `RUN_LEASE_EXPIRED`     | critical | any `RUNNING`/`TESTING` run past `lease_until`   | A worker is lost or stalled; the reaper must recover it.               |
| `WORKER_SILENT`         | critical | runs active but no live lease owner              | Same as above from the worker perspective.                             |
| `QUEUE_STUCK`           | warning  | oldest queued run ≥ 900 s (critical at ≥ 1800 s) | Backlog is not draining; check worker, DB locks and disk.              |
| `REPEATED_RUN_FAILURES` | warning  | ≥ 3 failures in 3600 s                           | Provider, credential or configuration problem rather than one bad run. |
| `LOW_DISK`              | critical | free space < 512 MiB on any monitored path       | Writes can fail; silent data loss is possible.                         |

Tune thresholds only with a recorded reason; the defaults match the beta's resource envelope.

## Capacity guidance

Baseline beta installation (one host, one API, one worker):

| Resource | Minimum     | Recommended       | Notes                                                                          |
| -------- | ----------- | ----------------- | ------------------------------------------------------------------------------ |
| CPU      | 2 vCPU      | 4 vCPU            | Agent/gate work is bursty; the worker is the largest consumer.                 |
| Memory   | 4 GiB       | 8 GiB             | PostgreSQL plus one agent run; more concurrent runs need more.                 |
| Disk     | 20 GiB free | 2× largest backup | Repositories, PostgreSQL WAL, agent workspaces and backups all share the host. |
| DB conns | -           | -                 | The API and worker each use a pool of at most 10 connections.                  |

Keep at least the 512 MiB reserve free on every monitored filesystem, plus the 256 MiB worker agent
reserve. Agent workspaces live in the temporary directory; a full `/tmp` fails runs before they
start. Backups on the same disk do not survive disk loss: keep one copy off the host.

## Retention

| Data                                    | Online retention                          | Notes                                                       |
| --------------------------------------- | ----------------------------------------- | ----------------------------------------------------------- |
| Container/application logs              | 14 days (rotated, 10 MiB × 5 per service) | Export before rotating if it is incident evidence.          |
| Support bundles                         | 30 days                                   | Delete sooner if they contain sensitive run ids/host paths. |
| Run events, transitions, diffs/evidence | 90 days                                   | Keep longer for an open incident or security event.         |
| Merged run records                      | Life of the installation                  | Audit trail for approvals and merges.                       |
| Database backups                        | 7 daily + pre-upgrade/pre-rollback        | Encrypt; keep one off-host. See operations-runbook.md.      |
| Security events (auth denials, merges)  | 1 year                                    | Preserve logs and bundles for any suspected compromise.     |

Automatic destructive pruning of run history is intentionally not part of this release. Retention
is an operator policy; never delete the active database, WAL, a verified backup or evidence of an
open incident. Compose log rotation is configured in `compose.yaml`.

## Failure modes, escalation and recovery

| Symptom / alert                       | First checks                                                                                | Recovery                                                                                                    | Escalate when                                               |
| ------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `QUEUE_STUCK`                         | `ops:status`; `docker compose ps`; worker logs; DB latency; disk free                       | Restart a wedged worker; confirm the reaper moves expired leases; free disk; investigate DB locks           | No run is claimed for 30 min after a healthy worker restart |
| `REPEATED_RUN_FAILURES`               | `ops:support-bundle`; `failuresByCategory`; provider status; credential **names**; quota    | Fix model/credential/quota; queued retries continue automatically; dispatch a new run for terminal failures | Provider is down or credentials are rejected after rotation |
| `DATABASE_UNAVAILABLE`                | `docker compose ps postgres`; logs; `df -h`; readiness                                      | Start PostgreSQL; wait for readiness; if corrupt, restore per operations-runbook                            | Data directory is damaged or a restore is needed            |
| `LOW_DISK`                            | `df -h`; bundle `disk`; backup sizes; `.partial-*` backups; unused images                   | Free space; prune only verified old backups/images; never delete active DB/WAL; re-run `ops:status`         | Free space cannot be recovered without stopping the service |
| `RUN_LEASE_EXPIRED` / `WORKER_SILENT` | Worker container state and logs; `run_transitions`                                          | Restart the worker; the 5s reaper requeues below the retry ceiling or ends `FAILED` at the ceiling          | A run is stuck `MERGING` or transitions stop being recorded |
| Provider auth/configuration failure   | Run error category `auth`/`configuration`; worker startup message (variable **names** only) | Rotate/fix the credential or model, restart the worker, dispatch a new run                                  | The provider rejects a known-good credential                |
| Backup/restore/upgrade failure        | `operations-runbook.md` failure table; backup manifest                                      | Use the documented restore/rollback; keep the failed artifact for evidence                                  | The last known-good backup is also unreadable               |
| Suspected security event              | Auth denial logs, merge transitions, bundle, THREAT_MODEL.md                                | Revoke sessions, rotate admin password/session secret/provider keys, preserve evidence, stop the deployment | Any confirmed credential exposure or unauthorized merge     |

Escalation path: operator → maintainer issue with the support bundle, timestamps, affected run ids
and the actions already taken. Never paste `.env`, cookies, tokens or repository contents into an
issue; use the redacted bundle.

## Post-incident evidence

Keep these in the incident record (private, access-controlled):

1. Start/end timestamps, detection source and the alerts that fired.
2. The support bundle generated during the incident and a second one after recovery.
3. `docker compose ps -a`, service logs (redacted), and `run_transitions` for affected runs.
4. Disk readings and the backup manifest/verification result if data was restored.
5. Actions taken and their result (restart, restore, rollback, credential rotation).
6. Root cause, customer impact, data-loss assessment and follow-up issue links.

Retain incident evidence for 90 days, or 1 year for security incidents. Do not delete a bundle while
an issue is open.

## Runbook walkthrough (tested commands)

This walkthrough was executed against a fresh PostgreSQL container with the current schema. Replace
the URL with the real one; do not echo it into logs.

```sh
# 1. Readiness and service state.
docker compose ps -a
curl -fsS http://127.0.0.1:8080/health/live
curl -fsS http://127.0.0.1:8080/health/ready

# 2. Queue/worker/run/disk signals (operator CLI, no published port).
docker compose --profile ops run --rm ops npm run ops:status

# 3. Evaluate alerts. Exit code 0 = clear, 1 = warning, 2 = critical.
docker compose --profile ops run --rm ops npm run ops:alerts

# 4. Collect a support bundle and inspect it before sharing.
docker compose --profile ops run --rm ops npm run ops:support-bundle
ls -l /data/support             # expect a 0600 file in a 0700 directory
grep -E 'password|token|secret|postgresql://' /data/support/orbit-support-*.json || echo 'no secrets found'

# 5. After recovery, confirm the alert cleared and keep both bundles.
docker compose --profile ops run --rm ops npm run ops:alerts
```

Expected healthy output (abridged):

```json
{
  "database": { "reachable": true, "latencyMs": 2, "error": null },
  "queue": { "queued": 0, "running": 0, "expiredLeases": 0, "recentFailureCount": 0 },
  "disk": [{ "path": "/data", "freeBytes": 12345678901, "error": null }],
  "alerts": []
}
```

The failure-injection evidence is automated: `tests/component/observability.spec.ts` covers database
loss and recovery, worker lease loss and reaping, provider failure and recovery, a low-disk
simulation, and a real support bundle. `tests/unit/observability.spec.ts` covers alert thresholds,
redaction and the bundle's exclusion rules. See TEST_PLAN.md (issue #27).
