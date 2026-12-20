# Orbit

Orbit is a strict TypeScript npm-workspaces monorepo. This foundation provides the API, web bootstrap, worker, shared contracts, versioned PostgreSQL migrations, and a local Linux Docker Compose stack. Product workflows and agent execution are not configured by this setup.

## Prerequisites

For the complete fresh-host procedure (supported host, credentials, smoke, browser and release evidence) see
[`docs/release-runbook.md`](./docs/release-runbook.md); the recorded milestone results are in
[`docs/release-evidence.md`](./docs/release-evidence.md). Backup, restore, upgrade and rollback procedures are in
[`docs/operations-runbook.md`](./docs/operations-runbook.md).

Release candidates are versioned and changelogged with `npm run release:prepare`, packaged as immutable
images with `npm run release:images` and a checksummed manifest with `npm run release:manifest`, and
validated from the artifacts alone with `npm run release:drill`. See
[`docs/release-candidate.md`](./docs/release-candidate.md) for the current candidate and its evidence.

- Linux with Docker Engine and Docker Compose v2
- Node.js 22.19 or newer and npm (Node.js 24 is used in the containers)

## Clean-checkout setup

1. Install the locked workspace dependencies:

   ```sh
   npm ci
   ```

2. Create local configuration. `.env` is ignored by Git; never commit it.

   ```sh
   cp .env.example .env
   ```

   Replace all three empty values in `.env`. `POSTGRES_PASSWORD` and `ORBIT_ADMIN_PASSWORD` must contain at least 12 characters, and `ORBIT_SESSION_SECRET` must contain at least 32. Use a URL-safe PostgreSQL password because Compose places it in `DATABASE_URL`. For example, `openssl rand -hex 24` generates a suitable password and `openssl rand -hex 32` generates a suitable session secret. Do not paste production credentials into this local file.

3. Build and start PostgreSQL, run migrations, and start the applications:

   ```sh
   docker compose up --build -d
   ```

   The one-shot `migrate` service runs after PostgreSQL is healthy. API and worker start only after migration exits successfully; web starts after both are healthy.

4. Verify the deployment:

   ```sh
   docker compose ps -a
   npm run test:smoke
   ```

   The smoke command requires all four long-running services to report `healthy`, requires `migrate` to have exited `0`, and checks the web page and API liveness/readiness. It prints the actual HTTP status and JSON readiness body. Open `http://localhost:8080` (or your `ORBIT_HTTP_PORT`).

5. Stop the stack without deleting data:

   ```sh
   docker compose down
   ```

   To intentionally erase the local PostgreSQL database and managed repositories, use `docker compose down -v`.

## Configuration

Compose reads `.env` automatically. Missing required values fail interpolation before containers start; invalid API/worker values fail process startup with the environment variable name and validation reason. Secret values are not included in validation errors.

| Variable                      | Required | Default             | Constraint                                                       |
| ----------------------------- | -------- | ------------------- | ---------------------------------------------------------------- |
| `POSTGRES_USER`               | no       | `orbit`             | PostgreSQL role name                                             |
| `POSTGRES_PASSWORD`           | yes      | none                | At least 12 characters; URL-safe for Compose                     |
| `POSTGRES_DB`                 | no       | `orbit`             | PostgreSQL database name                                         |
| `ORBIT_ADMIN_EMAIL`           | no       | `admin@example.com` | Valid email                                                      |
| `ORBIT_ADMIN_PASSWORD`        | yes      | none                | 12–1024 characters                                               |
| `ORBIT_SESSION_SECRET`        | yes      | none                | 32–1024 characters                                               |
| `ORBIT_HTTP_PORT`             | no       | `8080`              | Host port for web                                                |
| `ORBIT_AGENT_MODE`            | no       | `fake`              | `fake` (no model) or `fa` (real agent)                           |
| `ORBIT_FA_MODEL`              | fa only  | none                | Model id for `fa --model`; required in `fa` mode                 |
| `ORBIT_FA_PROVIDER`           | no       | none                | Provider id for `fa --provider`                                  |
| `ORBIT_FA_EXECUTABLE`         | no       | `fa`                | `fa` CLI path; the release worker image bundles the pinned CLI   |
| `ORBIT_FA_CREDENTIAL_ENV`     | fa only  | none                | Comma-separated credential variable NAMES forwarded only to `fa` |
| `ORBIT_FA_OUTPUT_MODE`        | no       | `json`              | `json` (prompt argv) or `rpc` (prompt on stdin)                  |
| `ORBIT_FA_ALLOW_AMBIENT_AUTH` | no       | `false`             | `true` only for a provider that needs no credentials             |
| `ORBIT_POLL_INTERVAL_MS`      | no       | `250`               | Worker queue poll interval, 50–60000 ms                          |
| `ORBIT_RUN_TIMEOUT_MS`        | no       | `120000`            | Worker agent timeout, 1000–600000 ms                             |
| `ORBIT_LEASE_SECONDS`         | no       | `120`               | Worker run lease duration (heartbeat renews it), 5–3600 s        |
| `ORBIT_WORKER_HEALTH_PORT`    | no       | `3001`              | Internal worker health port                                      |
| `ORBIT_BIND_HOST`             | no       | `0.0.0.0`           | API bind address; the desktop app sets `127.0.0.1`               |
| `ORBIT_WORKER_BIND_HOST`      | no       | `0.0.0.0`           | Worker health bind address; the desktop app sets `127.0.0.1`     |
| `ORBIT_DEPLOYMENT_PROFILE`    | no       | `development`       | `development` or fail-closed `production`                        |
| `COOKIE_SECURE`               | no       | `false`             | Required `true` in the production profile (HTTPS)                |
| `ORBIT_TRUST_PROXY`           | no       | `false`             | Required `true` in production; trusts exactly one proxy hop      |
| `ORBIT_PUBLIC_ORIGIN`         | prod     | none                | Public `https://` origin used for CSRF origin checks             |
| `ORBIT_HTTPS_BIND`            | no       | `127.0.0.1`         | Host interface for the HTTPS ingress in `compose.https.yaml`     |
| `ORBIT_HTTPS_PORT`            | no       | `8443`              | Host TLS port for the HTTPS ingress                              |
| `ORBIT_TLS_CERT_FILE`         | https    | none                | Host path to the PEM certificate chain (never committed)         |
| `ORBIT_TLS_KEY_FILE`          | https    | none                | Host path to the PEM private key (never committed)               |

Real-agent runs also accept bounded resource limits (`ORBIT_AGENT_MAX_RECORDS`,
`ORBIT_AGENT_MAX_RECORD_BYTES`, `ORBIT_AGENT_MAX_LINE_BYTES`, `ORBIT_AGENT_MAX_FILE_BYTES`,
`ORBIT_AGENT_MAX_OPEN_FILES`). The credential setup, defaults and release-blocker status are in the
[`docs/release-runbook.md`](./docs/release-runbook.md#real-fa-agent-separate-and-credentialed).

The Compose file constructs internal `DATABASE_URL` values. API listens internally on port `3000`; worker health listens internally on `3001`. Only web is published to the host, on `127.0.0.1` by default. For smoke against a different address, set `ORBIT_BASE_URL`; set `ORBIT_HTTP_PORT` in the shell as well when using a non-default published port.

Brute-force and authenticated workload controls are bounded per account and per user by cost class: failed logins are limited by both normalized account and client address, state-changing API requests (POST/PUT/PATCH/DELETE) share a per-user ceiling, and run dispatch has a stricter per-user ceiling. The defaults are `ORBIT_LOGIN_ACCOUNT_MAX_FAILURES=5`, `ORBIT_LOGIN_ADDRESS_MAX_FAILURES=20`, `ORBIT_AUTHENTICATED_RATE_LIMIT_MAX=600` mutations and `ORBIT_DISPATCH_RATE_LIMIT_MAX=30` dispatches per user per minute. Safe read-only requests (GET/HEAD) are authenticated and authorized on every route but are deliberately not count-limited: a read-only dashboard legitimately issues many concurrent requests and a per-user request quota cannot distinguish that from abuse, so reads are bounded by HTTP server and database pool capacity (verified by the 30-user read-only performance gate) while count limits protect the expensive surfaces. Human approval and merge authorization are unchanged by these limits.

### HTTPS production profile

For a controlled self-hosted beta behind TLS, use the HTTPS override instead of the plain HTTP stack:

```sh
ORBIT_PUBLIC_ORIGIN=https://orbit.example.com \
ORBIT_TLS_CERT_FILE=/etc/orbit/tls/fullchain.pem \
ORBIT_TLS_KEY_FILE=/etc/orbit/tls/privkey.pem \
docker compose -f compose.yaml -f compose.https.yaml up --build -d
```

`compose.https.yaml` publishes only the TLS ingress (port `8443`, bound to `127.0.0.1` unless `ORBIT_HTTPS_BIND` explicitly says otherwise), mounts the certificate and key read-only, and forces the API into the production profile with `COOKIE_SECURE=true`, one trusted proxy hop and an `https://` public origin. The API refuses to start if any of those production invariants is missing or insecure. Set `ORBIT_HTTPS_BIND=0.0.0.0` only when you deliberately want the TLS port on another interface; the default can never expose Orbit accidentally. Certificates and private keys are operator files and must never be committed.

Verify the profile without starting containers:

```sh
npm run verify:production-profile
```

Run the full HTTPS smoke (ephemeral self-signed certificate and throwaway credentials, cleaned up afterwards):

```sh
npm run verify:production-smoke
```

## Authentication and authorization

The API bootstraps the configured admin user at startup; there is no public registration endpoint. `POST /api/auth/login` verifies a scrypt password hash and creates a PostgreSQL-backed session. Only a SHA-256 hash of the random session token is stored. The `orbit_session` cookie is `HttpOnly`, `SameSite=Strict`, `Path=/`, expires after 12 hours, and adds `Secure` only when `COOKIE_SECURE=true` (required behind HTTPS). Login attempts are rate limited per client address and locked per account after repeated failures; unknown accounts get the same generic response.

Project access is governed by `project_members`. Creating a project records its creator as the owner member, and the migration backfills existing project owners. Every project, story, run, event, evidence, approval, and merge route resolves the requested identifier through that membership policy; a non-member receives the same `404` as a missing resource. Approval and merge mutations re-check membership inside their database transactions. The merge remains fail closed and still requires the recorded human approval.

## Projects, stories and `.orbit.yml`

`POST /api/projects` creates a project together with its managed Git repository. `GET /api/projects/{projectId}` and `GET /api/projects/{projectId}/stories/{storyId}` return only resources visible through `project_members`; a nested story id is resolved through its path project, so swapping ids across projects is a uniform `404`. Creating a story stores the refined form (title, description, acceptance criteria) in `refinedStory`.

Every managed repository is seeded with a versioned `.orbit.yml`, validated by `parseOrbitConfig` in `packages/contracts`:

```yaml
version: 1
gates:
  - id: tests # unique; lowercase letters, digits and hyphens
    command: node --test
    timeoutMs: 30000 # optional; 1000..300000, default 30000
```

The contract is strict: 1–10 gates, at most 64 KiB, bounded YAML aliases, and no unknown keys. `GET /api/projects/{projectId}/config` returns the validated configuration from the project's default branch (`400 ORBIT_CONFIG_INVALID` or `ORBIT_CONFIG_TOO_LARGE`, `404 ORBIT_CONFIG_NOT_FOUND`). `safeParseOrbitConfig` exposes structured errors for non-throwing boundaries, and the worker uses the same parser before running gates.

## Run lifecycle, dispatch and retries

A run is a persisted record with an explicit state machine (`packages/core/src/run-state.ts`): `QUEUED -> RUNNING -> TESTING -> AWAITING_APPROVAL -> MERGING -> MERGED`, with `FAILED` reachable from every non-terminal state and no edges out of `MERGED` or `FAILED`. `RUNNING`/`TESTING` may return to `QUEUED` for a retry. Every status write is a compare-and-swap on the expected status (and lease owner for worker writes) in the same transaction as an append-only `run_transitions` row recording the cause, actor type/id, attempt and bounded detail. `GET /api/runs/{runId}/transitions` exposes that history through the same membership authorization as the other run routes.

Dispatch is idempotent per `(project, Idempotency-Key)`: concurrent duplicates block on the unique constraint and then return the winning run instead of creating another execution. Workers lease queued runs with `FOR UPDATE SKIP LOCKED`; the lease is renewed by a heartbeat while the agent and gates execute. A run whose worker disappears is reaped after the lease expires: it returns to `QUEUED` while `attempt < maxAttempts`, otherwise it becomes terminal `FAILED` with `LEASE_EXPIRED`. The retry ceiling is the per-run `max_attempts` column (default `2`, i.e. one retry), shared by the worker failure path and the reaper. Merge stays fail closed: `beginMerge` re-checks membership, passed gates, independent review and the recorded human approval before `AWAITING_APPROVAL -> MERGING`.

## Agent execution and event streaming

The worker leases a run, clones the project into a fresh temporary workspace, and executes the selected adapter there. The deterministic fake agent is the default and reproduces the whole vertical slice without a model call; the `fa` adapter runs the real CLI as `fa --mode json --print --no-session [--provider … --model …] <prompt>` (or `--mode rpc` with the prompt sent as an RPC command on stdin). The release worker image bundles the pinned `fa` CLI (`@uranium89/fa` 0.4.0, MIT); `ORBIT_FA_EXECUTABLE` overrides it for a custom installation.

Agent and gate processes do not inherit the worker environment. Only `PATH`, locale, timezone and terminal variables are forwarded; `HOME`, `TMPDIR` and XDG directories are created inside the workspace, and database URLs, Docker endpoints, proxies and tokens are absent. In real-agent mode the provider credentials explicitly named in `ORBIT_FA_CREDENTIAL_ENV` are added to the `fa` child only; quality gates and every other child never receive them. Credentials are environment values, never argv, and are redacted before persistence. The workspace path is checked for traversal and symlink escapes, `prlimit` applies configurable CPU, file-size, open-file and core limits, and the timeout kills the whole process group.

Agent stdout is parsed as untrusted JSONL. Partial lines are buffered, malformed or schema-invalid lines are reported and skipped, oversized lines are discarded and resynchronized at the next newline, and the adapter's terminal record (`done` for the fake agent, `agent_settled` for `fa`) closes the stream so late records cannot be mistaken for new work. Stream errors are bounded, record types are sanitized before becoming event names, and payloads are size-bounded and redacted before persistence. Provider failures that survive `fa`'s own retries are extracted from the stream; authentication/configuration failures end the run as `FAILED`, while quota/provider/timeout failures use the bounded retry ceiling. `GET /api/runs/{runId}/events` returns ordered events and the SSE variant supports `Last-Event-ID` replay, keepalives, and reconnect after a stream error.

## Migrations

Versioned SQL files live in `packages/database/migrations/`. `OrbitStore.migrate()` records applied filenames in `schema_migrations`, uses the existing PostgreSQL advisory lock, and applies each new file in a transaction. Startup migration is idempotent.

The normal Compose startup runs migrations automatically. To run the one-shot migration again without restarting the applications:

```sh
docker compose run --rm migrate
```

For a host-managed PostgreSQL instance, set a valid URL explicitly and run:

```sh
DATABASE_URL='postgresql://USER:PASSWORD@HOST:5432/DATABASE' npm run db:migrate
```

Add future migrations as new sorted `.sql` files; do not edit a migration after it has been deployed.

## Health and verification

| Surface    | Endpoint/check                            | Meaning                                      |
| ---------- | ----------------------------------------- | -------------------------------------------- |
| PostgreSQL | `pg_isready`                              | Accepting database connections               |
| API        | `GET /health/live`                        | HTTP process is live; no database required   |
| API        | `GET /health/ready`                       | `SELECT 1` succeeds against PostgreSQL       |
| Worker     | `GET /health/ready` on internal port 3001 | Worker HTTP process and PostgreSQL are ready |
| Web        | `GET /health/web` on internal port 8080   | Nginx is serving the web container           |

Web proxies `/health/*` and `/api/*` to API, so browser and smoke requests use the same published origin. A successful readiness response is:

```json
{ "status": "ready", "database": "connected" }
```

Detailed queue, worker, run, database and disk signals are deliberately not exposed on these unauthenticated endpoints. Use the operator CLI (the Compose `ops` profile has no published port):

```sh
npm run ops:status          # counts, oldest queued run, expired leases, retries, disk, alerts
npm run ops:alerts          # exit 0 clear, 1 warning, 2 critical
npm run ops:support-bundle  # redacted diagnostics for support
```

SLOs, alert thresholds, capacity, retention, failure modes and incident ownership are in
[`docs/observability-runbook.md`](./docs/observability-runbook.md).

Run the repository checks with:

```sh
npm ci
npm run typecheck
npm run lint
npm run format:check
npm run test:unit
```

The real-PostgreSQL and deployment checks are:

```sh
npm run test:coverage   # component + functional + security suites with thresholds
npm run test:contract
npm run test:smoke      # needs the Compose stack
npm run verify:release # health, events, gates, diff, approval, merge and Git evidence
```

### Quality gates and CI

`.github/workflows/ci.yml` runs the same gates on every pull request and on `main`:

| Gate               | Command                                                                                               | Fails when                                                                                                          |
| ------------------ | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Static analysis    | `npm run typecheck`                                                                                   | Any strict TypeScript error                                                                                         |
| Lint               | `npm run lint`                                                                                        | Any ESLint error                                                                                                    |
| Format             | `npm run format:check`                                                                                | A file is not Prettier-formatted                                                                                    |
| Unit + regression  | `npm run test:unit`, `npx vitest run tests/domain/run-policy.spec.ts`                                 | Any unit or merge-policy failure (documented limit: 10 s)                                                           |
| Contract/fuzz/prop | `npm run test:contract`, `test:fuzz`, `test:property`                                                 | A parser, contract or property invariant fails                                                                      |
| Coverage           | `npm run test:coverage`                                                                               | Statements < 80% overall, or < 90% for `run-policy.ts` / `run-state.ts`                                             |
| Mutation           | `npm run test:mutation`                                                                               | Scoped core mutation score < 80%                                                                                    |
| Dependency audit   | `npm run audit`                                                                                       | Any high or critical advisory                                                                                       |
| Deployment         | `npm run test:smoke`, `test:acceptance`, `test:performance`, `verify:release`, `test:ui`, `test:a11y` | Smoke > 60 s, failed acceptance/release evidence, p95 ≥ 300 ms or error rate ≥ 1%, browser or accessibility failure |

The aggregate check `ci-required` is the one to require on a protected branch: it only passes when every job above passed. Artifacts (`coverage/`, `reports/mutation/`, `reports/performance.json`, `reports/acceptance.json`, and Playwright traces on failure) are uploaded per run. The pipeline uses no repository secret: the deployment job generates ephemeral credentials into the gitignored `.env`.

The read-only performance scenario (`scripts/performance.mjs`) runs 30 concurrent users for 10 s per endpoint against `/health/ready`, `/api/auth/me` and `/api/projects`, after a 3 s warm-up. autocannon exposes p97.5 rather than p95; because p97.5 ≥ p95, gating on p97.5 proves the p95 < 300 ms requirement. The documented environment is Linux x86_64, Node 24, Docker 29 and the Compose stack from `compose.yaml`.

The threat model and its test mapping live in [`THREAT_MODEL.md`](./THREAT_MODEL.md); `TEST_PLAN.md` records every test type with its status and evidence.

### Browser workflow tests

The web workflow (login, project/story creation, dispatch, live monitoring, gate/review/diff inspection, human approval and merge) is tested in a real browser against the Compose stack with the deterministic fake agent:

```sh
npx playwright install chromium   # once per machine
docker compose up --build -d
npm run test:ui                   # Chromium desktop + mobile
npm run test:a11y                 # axe checks on the critical pages
```

The tests read `ORBIT_ADMIN_EMAIL`/`ORBIT_ADMIN_PASSWORD` from the environment or the gitignored `.env`, and `ORBIT_BASE_URL` defaults to `http://127.0.0.1:8080`. They create their own throwaway projects and never use production data. `docs/usability-review.md` contains the moderated Nielsen/usability script that complements the automated checks.

## Desktop app (Electron)

`apps/desktop` packages Orbit as a self-contained Linux desktop application
(AppImage/deb). It supervises an embedded PostgreSQL instance, the API and the
worker, and shows the existing web UI - no Docker or Compose required. All
services bind to loopback, data lives under Electron `userData`, and quitting
the app stops the whole process tree. See
[`apps/desktop/README.md`](./apps/desktop/README.md) for the process boundary,
data layout, port strategy, development and packaging commands, and the
external `fa` CLI requirement for real agent runs (the deterministic fake agent
works without it). [`docs/desktop-release.md`](./docs/desktop-release.md) is
the installation, upgrade, checksum and clean-VM runbook.

## Local security boundaries

- PostgreSQL, API, and worker have no host-published ports; web is the only ingress and binds to `127.0.0.1` by default. The HTTPS production profile keeps the same rule with a TLS listener and read-only certificate mounts.
- Security headers (CSP, nosniff, frame denial, referrer policy, permissions policy) are set by both nginx and the API; HSTS is emitted only by the HTTPS production profile. The CSP keeps `script-src 'self'`; `style-src` allows inline styles because Ant Design 6 applies its theme through CSS-in-JS at runtime (a nonce cannot authorize inline style attributes). The style-only tradeoff is recorded as `RR-11` in [`THREAT_MODEL.md`](./THREAT_MODEL.md).
- API and worker run as the unprivileged `node` user with Linux capabilities dropped and `no-new-privileges` enabled.
- Database credentials and local secrets come only from ignored `.env` values. `.env.example` intentionally contains empty credential placeholders.
- Backend images install from `package-lock.json` with `npm ci`; container base images use explicit versioned tags.
- Migration files are trusted, reviewed repository inputs. Runtime request and environment data are never executed as SQL migration filenames.

For startup failures, inspect `docker compose ps -a` and `docker compose logs migrate api worker web`. Configuration errors identify the variable to fix without printing its secret value.
