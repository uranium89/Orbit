# Launch readiness: communications, admin setup, limitations, support and monitoring

Prepared for issue #29 as part of the 0.1.0-rc.3 go-live rehearsal. It is a draft for the product
owner's review: nothing here announces a release by itself, and the GO/NO-GO decision is recorded
separately.

## Launch communications (draft)

**Audience:** operators and developers who will self-host Orbit for a controlled beta.

**Short announcement**

> Orbit 0.1.0 is a local-first software factory: a refined story is dispatched to the `fa` coding
> agent, runs in an isolated worker, streams events, passes quality gates, and merges only after an
> explicit human approval. This first beta is self-hosted (Docker Compose on Linux, plus a desktop
> app). It runs with a deterministic fake agent by default; real-agent mode is optional and needs
> the `fa` CLI and provider credentials. Back up before you upgrade, and expect no SLA while the
> beta is controlled.

**Message rules**

- Say "beta", never "GA" or "production-ready".
- Say what was verified: human-approved merges, restore/rollback integrity, browser workflow,
  live `fa` acceptance on the packaged deployment (one Free model).
- Say what was not: physical host/desktop, signed artifacts, moderated usability, cross-version
  rollback, external users.
- Never include credentials, `.env` values, provider tokens, session cookies or agent output in
  announcements, screenshots or issues.

**Sequence**

| When     | Communication                                                                                |
| -------- | -------------------------------------------------------------------------------------------- |
| T-1 day  | Operator briefing: install steps, `.env` values, backup, support channel, rollback criteria. |
| T-0      | Announcement above + link to the release notes and this document.                            |
| T+1 day  | First monitoring summary (`ops:status`, `ops:alerts`, failed runs, disk).                    |
| T+7 days | Weekly review: incidents, error budget, usability feedback, follow-up issues.                |
| On NO-GO | Short note that the launch is deferred and which blockers are open.                          |

## Admin setup (verified steps)

1. **Prerequisites:** Linux x86_64, Docker 24+ with Compose v2, Node 22.19+ only for smoke/browser
   scripts, and a free port (default 8080).
2. **Get and verify the bundle:** download the release-candidate bundle, then `sha256sum -c
SHA256SUMS`. A mismatch means the download is corrupt or modified: do not install it.
3. **Configure:** copy `.env.example` to `.env` and fill every empty value. Generate URL-safe
   secrets (`openssl rand -hex …`) for `POSTGRES_PASSWORD`, `ORBIT_ADMIN_PASSWORD` and
   `ORBIT_SESSION_SECRET`. Never commit `.env`.
4. **Install the exact artifacts:**
   `docker load -i orbit-images-<version>.tar`, `export ORBIT_RELEASE_VERSION=<version>`, then
   `docker compose -f compose.yaml -f compose.release.yaml up --no-build -d`. The overlay pins
   `pull_policy: never`; a missing image fails instead of being built or pulled.
5. **Verify:** `docker compose ps -a` (postgres/api/worker/web healthy, `migrate` exited 0) and
   `npm run test:smoke`. Sign in at `http://127.0.0.1:8080` with `ORBIT_ADMIN_EMAIL` /
   `ORBIT_ADMIN_PASSWORD`.
6. **Optional real agent:** the release worker image already bundles the pinned `fa` CLI
   (0.4.0). Set `ORBIT_AGENT_MODE=fa`, `ORBIT_FA_MODEL`, `ORBIT_FA_CREDENTIAL_ENV` and the named
   credential in the worker environment (never in argv or the repository). Keep
   `ORBIT_FA_ALLOW_AMBIENT_AUTH=0` unless the provider needs no credentials. Check it with
   `docker compose exec -T worker fa --version` and
   `docker compose exec -T worker node scripts/fa-preflight.mjs`.
7. **Before the first real project:** take a backup (`docker compose --profile ops run --rm ops npm
run db:backup`) and verify it (`db:verify-backup`).
8. **Support directory (finding F1, fixed for fresh installs):** the ops image pre-creates
   `/data/support` as `node`-owned and `0700`, so `ops:support-bundle` runs as the default
   unprivileged user. Only a support volume created by an older image needs a one-time ownership
   repair; see `docs/observability-runbook.md`. Never run the bundle command as root.

## Known limitations of this beta

- No SLA and no 24/7 on-call; support is best-effort through the issue tracker.
- Real-agent mode is optional. The release worker image bundles the pinned `fa` CLI (0.4.0,
  MIT) and a packaged live acceptance passed with `opencode-go/subq-savant-1.4-free` (run
  `625f3cdf-…`, 45.3 s, human-approved merge); the fake agent remains the release gate. `RR-7`
  remains qualified for other providers, paid-model quota/cost behavior and concurrent agent
  load.
- No artifact signing or attestation; integrity rests on SHA-256 checksums, pinned image ids and
  source provenance. See [go-live/signing-status.md](./go-live/signing-status.md) for the inventory
  and the operator signing procedure.
- The desktop app was validated under `xvfb` and by package inspection, not on a physical desktop;
  the Compose deployment was drilled in a clean directory, not on a fresh physical host. The
  physical-host and physical-desktop checklists are in
  [go-live/](./go-live/README.md) and are not yet run.
- Cross-version rc.5 -> rc.6 -> rc.5 rollback is drilled for the current (unchanged) migration set;
  a rollback across a migration boundary is still unproven. See
  [go-live/two-version-rollback-drill.md](./go-live/two-version-rollback-drill.md).
- Capacity was measured for a 30-connection read-only scenario on a 2 vCPU host with one worker;
  concurrent agent runs are not benchmarked.
- No moderated usability study and no external-user onboarding yet; the session record template is
  in [go-live/usability-session-record-template.md](./go-live/usability-session-record-template.md).
- Provider quota, rate-limit and cost behavior is known only from a small number of Free-model runs;
  the bounded beta envelope is in [go-live/beta-capacity-envelope.md](./go-live/beta-capacity-envelope.md).

## Support channel

- **Product and operational questions:** GitHub issue tracker,
  <https://github.com/uranium89/Orbit/issues>. Include Orbit version, deployment profile, what you
  ran, what you expected and what happened.
- **Diagnostics:** attach the redacted support bundle (`ops:support-bundle`), never `.env`, the
  database dump, provider credentials or session cookies. Inspect the bundle before sharing.
- **Security reports:** contact the maintainers privately (repository security advisory or the
  maintainer address in the repository profile) before opening a public issue.
- **Response targets for the beta:** support bundle within 10 minutes of a request, first reply
  within 2 business days. There is no on-call rotation.

## Post-launch monitoring checklist

First 24 hours (check every 1–4 hours):

- [ ] `GET /health/ready` returns 200 for API and worker (`ops:status` if it does not).
- [ ] `docker compose ps -a`: all services healthy, `migrate` exited 0, no restart loops.
- [ ] `npm run ops:alerts` is empty; investigate any `DATABASE_UNAVAILABLE`,
      `RUN_LEASE_EXPIRED`, `WORKER_SILENT`, `QUEUE_STUCK` or `LOW_DISK` immediately.
- [ ] Queued runs drain; `oldestQueuedSeconds` stays under 15 minutes.
- [ ] Failed runs are triaged by category; three failures in an hour triggers
      `REPEATED_RUN_FAILURES`.
- [ ] Disk free space on the repository, backup and support paths stays above the reserve.
- [ ] A scheduled backup completed and `db:verify-backup` passed.
- [ ] Login 429s are the documented rate limit, not a lockout incident.
- [ ] No merge exists without a recorded human approval.

First 7 days:

- [ ] Daily alerts/status review and backup verification; one restore drill.
- [ ] Review usability feedback and file issues with owner and priority.
- [ ] Confirm the support response targets and update the runbooks with anything learned.
- [ ] Keep the previous bundle and pre-upgrade backup until the release is accepted.

First 30 days:

- [ ] Review SLOs (availability, queue freshness, run convergence, backup recoverability).
- [ ] Decide whether F1/F2/F3 are fixed before the next release.
- [ ] Keep at least one backup copy off the host (3-2-1).

## Immediate rollback criteria

Roll back (operations runbook, § Rollback) and open an incident when any of these holds:

- API or worker unavailable for more than 5 minutes, or `DATABASE_UNAVAILABLE` persists.
- Any data loss, corruption, failed restore or failed backup verification.
- Any merge without explicit human approval, or evidence/diff mismatch.
- A security incident, credential exposure or unauthorized access.
- Error rate above 5% or p95 latency above the SLO for 15 minutes.
- Queue stuck for more than 30 minutes with a healthy worker.
- Disk below the reserve on a monitored path.

Record the incident timeline, the redacted evidence, the rollback reason and the outcome in a
GitHub issue. Never attach secrets or unredacted provider output.
