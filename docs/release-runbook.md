# Release runbook: fresh-host Compose deployment

This is the supported path from a fresh Linux host to a healthy Orbit deployment and a complete
browser acceptance run. Every step is a copy-pasteable command; if one fails, use the
troubleshooting table rather than an ad-hoc fix.

## Supported host

- Linux x86_64 (validated on Ubuntu 24.04.5 LTS, kernel 7.0.0-1020-azure, 2 vCPU, 7.7 GiB RAM).
- Docker Engine 24+ with the Compose v2 plugin (`docker compose version`).
- Node.js 22.19+ and npm 10+ on the host. They are only needed for the smoke/acceptance/performance
  scripts and Playwright; the application itself runs in the containers (Node 24).
- `git`, `curl`, `openssl`, and port `8080` free (or set `ORBIT_HTTP_PORT`).

## 1. Get the release artifacts

Download the `release-candidate-<version>` bundle from the release workflow run
(Actions -> Release candidate -> Artifacts) or from the GitHub prerelease assets:

```sh
mkdir orbit-release && cd orbit-release
gh run download <run-id> -n release-candidate-<version>
# or, once the prerelease exists:
# gh release download v<version> --pattern '*'
```

The bundle contains `orbit-images-<version>.tar`, `orbit-source-<version>.tar.gz`,
`compose.yaml`, `compose.release.yaml`, `.env.example`, the desktop installers, `MANIFEST.json`,
`SHA256SUMS` and `release-notes.md`. Verify it before using anything:

```sh
sha256sum -c SHA256SUMS
```

The manifest records the source commit and tree, the container image ids and every artifact hash.
A mismatch means the download is corrupt or was modified: do not install it.

To run the smoke/acceptance/browser checks you also need the exact tagged source and its dev
dependencies. Keep that checkout separate from the deployment directory:

```sh
git clone --branch v<version> --depth 1 https://github.com/uranium89/Orbit.git orbit-src
cd orbit-src && npm ci
```

`npm ci` must finish without modifying `package-lock.json`. Playwright is a dev dependency; its
browser binary is installed in step 6.

## 2. Configure the environment

Run this in the deployment directory (`orbit-release`), next to the downloaded `compose.yaml`:

```sh
cp .env.example .env
```

Fill every empty value in `.env`. `.env` is gitignored; never commit it and never use production
credentials here.

```sh
printf 'POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 24)"
printf 'ORBIT_ADMIN_PASSWORD=%s\n' "$(openssl rand -hex 16)"
printf 'ORBIT_SESSION_SECRET=%s\n' "$(openssl rand -hex 32)"
```

Paste those values into `.env` (or export them for a one-off run). Requirements:

| Variable               | Requirement                                      |
| ---------------------- | ------------------------------------------------ |
| `POSTGRES_PASSWORD`    | At least 12 characters, URL-safe (hex is safest) |
| `ORBIT_ADMIN_PASSWORD` | 12–1024 characters                               |
| `ORBIT_SESSION_SECRET` | 32–1024 characters                               |
| `ORBIT_ADMIN_EMAIL`    | Valid email (defaults to `admin@example.com`)    |
| `ORBIT_HTTP_PORT`      | Host port for web (defaults to `8080`)           |
| `ORBIT_AGENT_MODE`     | `fake` for this runbook (default)                |

Missing required values fail `docker compose` interpolation before any container starts.

## 3. Install the release images and start the stack

```sh
docker load -i orbit-images-<version>.tar
export ORBIT_RELEASE_VERSION=<version>
docker compose -f compose.yaml -f compose.release.yaml up --no-build -d
```

`compose.release.yaml` pins `pull_policy: never` and `--no-build` forbids a source build, so the
host runs exactly the images whose ids are in `MANIFEST.json`. With `ORBIT_RELEASE_VERSION` unset
Compose fails before starting anything; a missing image fails instead of being built or pulled.

Expected: `postgres` becomes healthy, the one-shot `migrate` service exits `0`, then `api` and
`worker` become healthy and `web` starts.

For a controlled self-hosted beta behind TLS, add the HTTPS ingress profile to the same release
overlay:

```sh
ORBIT_PUBLIC_ORIGIN=https://orbit.example.com \
ORBIT_TLS_CERT_FILE=/etc/orbit/tls/fullchain.pem \
ORBIT_TLS_KEY_FILE=/etc/orbit/tls/privkey.pem \
docker compose -f compose.yaml -f compose.release.yaml -f compose.https.yaml up --no-build -d
```

The TLS port defaults to loopback (`127.0.0.1:8443`); set `ORBIT_HTTPS_BIND` only when you
deliberately expose it. The API refuses to start unless cookies are Secure, the single proxy hop is
trusted and `ORBIT_PUBLIC_ORIGIN` is https. Certificates and keys are operator files and are
mounted read-only; never commit them. Validate with `npm run verify:production-profile` and
`npm run verify:production-smoke`.

## 4. Verify the deployment (smoke)

Run `docker compose` from the deployment directory, and the npm scripts from the tagged
`orbit-src` checkout with the deployment values exported (they are never printed):

```sh
docker compose -f compose.yaml -f compose.release.yaml ps -a
set -a; . /path/to/orbit-release/.env; set +a
cd /path/to/orbit-src
npm run test:smoke
```

Expected output ends with the real readiness response:

```
Compose services healthy: postgres, api, worker, web; migrate exited 0.
GET http://127.0.0.1:8080/health/ready
HTTP 200
{"status":"ready","database":"connected"}
GET http://127.0.0.1:8080/ -> HTTP 200
```

Open `http://127.0.0.1:8080` and sign in with `ORBIT_ADMIN_EMAIL` / `ORBIT_ADMIN_PASSWORD`.

## 5. API acceptance and performance

```sh
npm run test:acceptance
npm run test:performance
```

- Acceptance drives login → project/story → idempotent dispatch → gates/review → human approval →
  merge over HTTP and writes `reports/acceptance.json`.
- Performance runs the documented 30-user read-only scenario and enforces p95 < 300 ms and an error
  rate < 1% (`reports/performance.json`).

## 6. Browser workflow and accessibility

```sh
npx playwright install --with-deps chromium   # once per host; --with-deps needs sudo
npm run test:ui                              # Chromium desktop + Pixel 7
npm run test:a11y                            # axe WCAG 2 A/AA and 2.1 A/AA
```

`test:ui` logs in, creates a project and refined story, dispatches it, watches live events, inspects
gates/review/exact diff, approves, merges, and writes `reports/browser-execution.json`. It needs the
credentials from `.env` (or the environment). The login rate limit is 5/minute per address, so a
throttled run waits out the documented window instead of failing.

## 7. Capture the release evidence

```sh
npm run verify:release
```

This records health responses, the ordered event stream, gate/review/diff evidence, the merge
denial before approval, the approval, the merge, and the final Git state of the managed repository
(second parent, ancestry, branch head, exact diff match) into `reports/release-evidence.json`.

## 8. Back up before changing the deployment

The supported backup, restore, upgrade and rollback procedures, RPO/RTO targets and retention
guidance are in [operations-runbook.md](./operations-runbook.md). At minimum, take a verified
backup before an upgrade:

```sh
docker compose --profile ops run --rm ops npm run db:backup
```

## 9. Roll back to the previous release

Rollback restores the previous image archive and, when the release applied a migration, the
pre-upgrade database backup. Keep the previous bundle (`orbit-images-<previous>.tar`,
`MANIFEST.json`, `SHA256SUMS`) and its pre-upgrade backup until the new release is accepted.

```sh
# 1. Stop the application and restore the pre-upgrade backup (docs/operations-runbook.md).
docker compose -f compose.yaml -f compose.release.yaml stop api worker web
docker compose --profile ops run --rm ops npm run db:rollback -- --backup /data/backups/backup-... --confirm

# 2. Install and start the previous release images.
docker load -i orbit-images-<previous>.tar
export ORBIT_RELEASE_VERSION=<previous>
docker compose -f compose.yaml -f compose.release.yaml up --no-build -d

# 3. Re-run the smoke check and sign in again.
npm run test:smoke
```

Starting an older application against a newer schema fails closed with
`DATABASE_SCHEMA_INCOMPATIBLE`; that is the guard, not a reason to edit `schema_migrations` by hand.

The rc.5 -> rc.6 -> rc.5 drill exercised this procedure end to end (real data, verified pre-upgrade
backup, upgrade, application + Git integrity checks, rollback restore, smoke). Both candidates share
the same migration set, so the drill proves cross-version application rollback, not a rollback
across a migration boundary. See [go-live/two-version-rollback-drill.md](./go-live/two-version-rollback-drill.md).

## 10. Stop or reset

```sh
docker compose -f compose.yaml -f compose.release.yaml down      # keeps data
docker compose -f compose.yaml -f compose.release.yaml down -v   # erases the local database and managed repositories
```

## Troubleshooting

| Symptom                                                   | Cause and fix                                                                                                      |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `Set POSTGRES_PASSWORD in .env` (or another `:?` message) | A required value is empty. Fill it in `.env`; do not bypass interpolation.                                         |
| `Invalid ... configuration` naming a variable             | The value violates the documented constraint (length, URL protocol, enum). Fix the value, not the check.           |
| `permission denied` talking to the Docker socket          | Add the user to the `docker` group and re-login, or run with `sudo`.                                               |
| `sha256sum: ... FAILED`                                   | The bundle is corrupt or was modified. Download it again; never install it.                                        |
| `Set ORBIT_RELEASE_VERSION ...`                           | Export the version from the bundle (`export ORBIT_RELEASE_VERSION=<version>`) before Compose.                      |
| `No such image: orbit-app:<version>`                      | `docker load -i orbit-images-<version>.tar` did not run or failed; load the archive from the verified bundle.      |
| `port is already allocated` for 8080                      | Set `ORBIT_HTTP_PORT=8081` in `.env` and in the shell before running scripts.                                      |
| `migrate` exits non-zero                                  | `docker compose logs migrate`; usually a bad `POSTGRES_PASSWORD` (non URL-safe) or a PostgreSQL startup issue.     |
| `api`/`worker` unhealthy                                  | `docker compose logs api worker`; check database readiness and that the migration completed.                       |
| Login returns 429                                         | The per-address login limit (5/minute). Wait one minute; do not disable the limit for a release run.               |
| Playwright: `Executable doesn't exist`                    | `npx playwright install chromium` (with `--with-deps` on a fresh host).                                            |
| `test:ui` cannot find credentials                         | Set `ORBIT_ADMIN_EMAIL`/`ORBIT_ADMIN_PASSWORD` in the environment or in the gitignored `.env`.                     |
| `verify:release` cannot read the repository               | It reads `/data/repositories/<projectId>.git` through `docker compose exec api git`; the Compose stack must be up. |

## Real `fa` agent (separate and credentialed)

The release path uses the deterministic fake agent. Real `fa` runs are a separate, credentialed
activity: they are never part of CI or the release gate, and this runbook claims no live-model
success. `fa` is the `pi` coding CLI (verified against 0.4.0).

### Bundled fa CLI (issue #43)

The release worker image **includes** the `fa` CLI, so real-agent mode needs no host binary, bind
mount or derived image:

- Package: the public npm package [`@uranium89/fa`](https://www.npmjs.com/package/@uranium89/fa),
  pinned exactly to **0.4.0** in `Dockerfile` (`ARG FA_VERSION`). The license is MIT.
- The `worker` build stage installs it globally, so `/usr/local/bin/fa` is on the default `PATH`
  of the unprivileged `node` user. The build fails if `fa --version` does not match the pin.
- Cost: the worker image is about 135 MB larger than the API image (424 MB vs 290 MB); the CLI
  and its production dependencies occupy about 184 MB installed. The API and migration images do
  not include it, and the release manifest pins each image id separately.
- No host `HOME`, auth file or Docker socket is mounted. Credentials still arrive only as named
  environment variables (below). `ORBIT_FA_EXECUTABLE` remains available for a custom CLI path.

Check the packaged CLI and the adapter preflight (no model call, no credentials):

```sh
docker compose exec -T worker fa --version
docker compose exec -T worker node scripts/fa-preflight.mjs
```

The preflight prints the version and path, proves that a fully configured adapter passes, and
asserts the actionable failures `FA_EXECUTABLE_NOT_FOUND`, `FA_MODEL_MISSING`,
`FA_CREDENTIALS_UNCONFIGURED` and `FA_CREDENTIAL_MISSING` (variable names only, never values).
`scripts/smoke.mjs` runs it automatically against the Compose worker, and the release drill runs
it inside the installed release image.

### Supported credential path

Orbit supports **environment credentials only**, copied into the `fa` child by name. It does not
mount or read `~/.fa/agent/auth.json`, because the agent runs with a workspace-local `HOME`. Put
these in the worker environment (for Compose, the gitignored `.env`):

```sh
# Never commit these values.
ORBIT_AGENT_MODE=fa
ORBIT_FA_PROVIDER=fpt                    # optional; also accepts provider/model in ORBIT_FA_MODEL
ORBIT_FA_MODEL=<model-id>               # required; list with `fa --list-models`
ORBIT_FA_CREDENTIAL_ENV=FPT_API_KEY      # comma-separated credential variable NAMES
FPT_API_KEY=<provider credential>       # value comes from your secret manager
```

Common provider variables are `FPT_API_KEY`, `OPENCODE_API_KEY`, `OPENAI_API_KEY`,
`ANTHROPIC_API_KEY` and `GEMINI_API_KEY`. `compose.yaml` passes `FPT_API_KEY` and
`OPENCODE_API_KEY` through to the worker by default; for another provider add
`YOUR_PROVIDER_API_KEY: ${YOUR_PROVIDER_API_KEY:-}` to the worker environment. The desktop app
forwards only `ORBIT_FA_*`, the limits below, and the credential names listed in
`ORBIT_FA_CREDENTIAL_ENV`.

Rules enforced by the worker:

- Only names listed in `ORBIT_FA_CREDENTIAL_ENV` reach the `fa` child. Gates and other children
  never receive them. Reserved names (`DATABASE_URL`, `DOCKER_*`, `ORBIT_*`, `HOME`, `PATH`, …) are
  rejected.
- Credentials are passed as environment variables, never as `--api-key` argv, and their values are
  redacted before events, DTOs, reports or Git evidence are written.
- In `fa` mode a model and a credential source are required. Missing values fail startup with the
  variable **name** and an actionable message, never the value.
- `ORBIT_FA_ALLOW_AMBIENT_AUTH=1` is only for a provider that needs no credentials (for example a
  local OpenAI-compatible endpoint).

### Output modes and failure policy

`ORBIT_FA_OUTPUT_MODE=json` (default) passes the prompt as argv:
`fa --mode json --print --no-session [--provider … --model …] <prompt>`.
`ORBIT_FA_OUTPUT_MODE=rpc` starts `fa --mode rpc --no-session …` and sends the prompt as the RPC
`prompt` command on stdin. Both modes were checked against the installed CLI without a model call
by the adapter contract suite.

Provider authentication and configuration failures end the run as terminal `FAILED` instead of
burning retries. Quota, provider, timeout and unknown failures stay retryable up to the run's
`max_attempts`, then become `FAILED`; an expired lease is reaped by the worker. Every path
therefore converges on an observable terminal run.

### Limits

| Variable                       | Default     | Constraint     |
| ------------------------------ | ----------- | -------------- |
| `ORBIT_RUN_TIMEOUT_MS`         | `120000`    | 1000–600000 ms |
| `ORBIT_AGENT_MAX_RECORDS`      | `10000`     | 1–100000       |
| `ORBIT_AGENT_MAX_RECORD_BYTES` | `1048576`   | 1 KiB–10 MiB   |
| `ORBIT_AGENT_MAX_LINE_BYTES`   | `1048576`   | 1 KiB–10 MiB   |
| `ORBIT_AGENT_MAX_FILE_BYTES`   | `268435456` | 1 KiB–2 GiB    |
| `ORBIT_AGENT_MAX_OPEN_FILES`   | `2048`      | 16–65536       |
| `ORBIT_AGENT_MIN_FREE_BYTES`   | `268435456` | 0–10 TiB       |

### Live acceptance smoke

A live acceptance smoke is recorded only when provider credentials are available and the operator
has explicitly approved a live model call. Run the normal acceptance flow with
`ORBIT_AGENT_MODE=fa` and retain the driver's redacted report plus the run's gates, review and exact
diff.

Recorded on packaged release Compose deployments, using the bundled worker `fa` 0.4.0 and
`opencode-go/subq-savant-1.4-free`:

- **0.1.0-rc.7 (issue #63):** run `16b5153e-d3be-4027-8ef9-449948160eaf` **passed** in 79.2 s
  (redacted report `reports/live-fa-acceptance-packaged-rc7.json`, gitignored): observed status
  sequence `QUEUED → RUNNING → AWAITING_APPROVAL` (the audited transitions include `TESTING`),
  gates `security`+`tests` passed, independent review approved, pre-approval merge denied with 409,
  human approval recorded, merged `9c654a18…`, 6 audited transitions, diff 2354 bytes / SHA-256
  `6af4170a…`. The worker ran the separated Stories/Runs pages artifact of this candidate.
- **0.1.0-rc.6 (issue #58):** run `35a7644a-e33c-4ecd-a27e-0d18c30ef2bb` **passed** in 31.2 s
  (redacted report `reports/live-fa-acceptance-packaged-rc6.json`, gitignored): observed status
  sequence `QUEUED → RUNNING → AWAITING_APPROVAL` (the audited transitions include `TESTING`),
  gates `security`+`tests` passed, independent review approved, pre-approval merge denied with 409,
  human approval recorded, merged `1aa8c8db…`, 6 audited transitions, diff 1070 bytes / SHA-256
  `abfde79e…`. The worker ran the shadcn/ui web artifact of this candidate.
- **0.1.0-rc.5 (issue #53):** run `40a94401-60f6-4fa0-97bf-148d9db23710` **passed** in 57.3 s
  (redacted report `reports/live-fa-acceptance-packaged-rc5.json`, gitignored): observed status
  sequence `QUEUED → RUNNING → AWAITING_APPROVAL` (the audited transitions include `TESTING`),
  gates `security`+`tests` passed, independent review approved, pre-approval merge denied with 409,
  human approval recorded, merged `b45ad485…`, 6 audited transitions, diff 1822 bytes / SHA-256
  `5b37fabb…`. Distinct from the rc.4 run below.
- **0.1.0-rc.4 (issue #49):** run `b9e0b99b-21e6-4d45-97ca-4505c938fa56` **passed** in 83.6 s
  (redacted report `reports/live-fa-acceptance-packaged-rc4.json`, gitignored):
  `QUEUED → RUNNING → TESTING → AWAITING_APPROVAL`, gates `security`+`tests` passed, independent
  review approved, pre-approval merge denied with 409, human approval recorded, merged
  `c1b7a6f5…`, 6 audited transitions.
- **0.1.0-rc.3 (issue #43):** run `625f3cdf-044f-46ef-88b9-4b40685af2cd` **passed** in 45.3 s
  (redacted report `reports/live-fa-acceptance-packaged.json`, gitignored), merged `581409045e1d…`.
- In these runs the credential was supplied by variable name only
  (`ORBIT_FA_CREDENTIAL_ENV=OPENCODE_API_KEY`); it was never argv, never printed and never mounted
  into the worker. The host auth file and `PI_CODING_AGENT_DIR` were not forwarded.

This is separate from the earlier source-stack runs recorded in `docs/go-live-rehearsal.md`.
`RR-7` is therefore addressed for these packaged Free-model acceptances, but remains a qualified
risk for other providers, paid-model quota/cost behavior and concurrent agent load.

## Evidence checklist

- [ ] `sha256sum -c SHA256SUMS` in the downloaded release bundle
- [ ] `docker compose -f compose.yaml -f compose.release.yaml ps -a`: postgres/api/worker/web healthy, migrate exited 0
- [ ] `npm run test:smoke` (HTTP readiness body captured)
- [ ] `npm run test:acceptance` → `reports/acceptance.json`
- [ ] `npm run test:performance` → `reports/performance.json`
- [ ] `npm run test:ui` and `npm run test:a11y` → `reports/browser-execution.json`
- [ ] `npm run verify:release` → `reports/release-evidence.json`
- [ ] `npm run test:security`, `npm run test:contract`, `npm run test:mutation`, `npm run test:coverage`
- [ ] `npm run release:verify` on the bundle (manifest, checksums and provenance)
- [ ] `npm run release:drill` from the bundle (install, acceptance, backup/verify, restore)
- [ ] No secret in `git status` or in any report
