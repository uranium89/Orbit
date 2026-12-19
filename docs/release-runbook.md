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

## 1. Get the release

```sh
git clone https://github.com/uranium89/Orbit.git
cd Orbit
git checkout main
npm ci
```

`npm ci` must finish without modifying `package-lock.json`. Playwright is a dev dependency; its
browser binary is installed in step 6.

## 2. Configure the environment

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

## 3. Start the stack

```sh
docker compose up --build -d
```

Expected: `postgres` becomes healthy, the one-shot `migrate` service exits `0`, then `api` and
`worker` become healthy and `web` starts. The first build downloads the base images and takes
several minutes.

## 4. Verify the deployment (smoke)

```sh
docker compose ps -a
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

## 8. Stop or reset

```sh
docker compose down      # keeps data
docker compose down -v   # erases the local database and managed repositories
```

## Troubleshooting

| Symptom                                                   | Cause and fix                                                                                                      |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `Set POSTGRES_PASSWORD in .env` (or another `:?` message) | A required value is empty. Fill it in `.env`; do not bypass interpolation.                                         |
| `Invalid ... configuration` naming a variable             | The value violates the documented constraint (length, URL protocol, enum). Fix the value, not the check.           |
| `permission denied` talking to the Docker socket          | Add the user to the `docker` group and re-login, or run with `sudo`.                                               |
| `port is already allocated` for 8080                      | Set `ORBIT_HTTP_PORT=8081` in `.env` and in the shell before running scripts.                                      |
| `migrate` exits non-zero                                  | `docker compose logs migrate`; usually a bad `POSTGRES_PASSWORD` (non URL-safe) or a PostgreSQL startup issue.     |
| `api`/`worker` unhealthy                                  | `docker compose logs api worker`; check database readiness and that the migration completed.                       |
| Login returns 429                                         | The per-address login limit (5/minute). Wait one minute; do not disable the limit for a release run.               |
| Playwright: `Executable doesn't exist`                    | `npx playwright install chromium` (with `--with-deps` on a fresh host).                                            |
| `test:ui` cannot find credentials                         | Set `ORBIT_ADMIN_EMAIL`/`ORBIT_ADMIN_PASSWORD` in the environment or in the gitignored `.env`.                     |
| `verify:release` cannot read the repository               | It reads `/data/repositories/<projectId>.git` through `docker compose exec api git`; the Compose stack must be up. |

## Live model testing (separate and credentialed)

This runbook deliberately uses the deterministic fake agent. A live `fa` model test is a different,
credentialed activity: set `ORBIT_AGENT_MODE=fa` and provide the model provider's credentials to the
worker environment, then run the same acceptance flow and record the result separately. It is never
part of CI or the release gate, and no live-model success is claimed here. The real `fa` argument
construction (`fa --mode json|rpc --print --no-session <prompt>`) is verified without model access by
`npm run test:contract`.

## Evidence checklist

- [ ] `docker compose ps -a`: postgres/api/worker/web healthy, migrate exited 0
- [ ] `npm run test:smoke` (HTTP readiness body captured)
- [ ] `npm run test:acceptance` → `reports/acceptance.json`
- [ ] `npm run test:performance` → `reports/performance.json`
- [ ] `npm run test:ui` and `npm run test:a11y` → `reports/browser-execution.json`
- [ ] `npm run verify:release` → `reports/release-evidence.json`
- [ ] `npm run test:security`, `npm run test:contract`, `npm run test:mutation`, `npm run test:coverage`
- [ ] No secret in `git status` or in any report
