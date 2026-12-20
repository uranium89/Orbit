# Orbit Desktop (`apps/desktop`)

Electron shell that runs the Orbit software factory as a self-contained local
application. It does **not** use Docker or Compose: PostgreSQL binaries ship
with the app through [`embedded-postgres`](https://www.npmjs.com/package/embedded-postgres),
and the API, worker and web UI are started by the app itself.

## Process boundary

```
┌──────────────────────────── Electron main (Node privileges) ────────────────────────────┐
│ desktop backend                                                                          │
│   • embedded PostgreSQL (127.0.0.1, random free port)                                    │
│   • migrations (bundled packages/database)                                               │
│   • API child process (127.0.0.1)                                                         │
│   • worker child process (health on 127.0.0.1)                                            │
│   • local UI origin: static web assets + /api,/health reverse proxy (127.0.0.1)           │
│   • settings/secrets in <userData>/settings.json (0600)                                   │
└───────────────────────────────────────────┬──────────────────────────────────────────────┘
                                            │ contextBridge: getStatus / onStatus / retry only
┌───────────────────────────────────────────▼──────────────────────────────────────────────┐
│ Renderer: the existing Orbit web UI                                                       │
│ contextIsolation: true, sandbox: true, nodeIntegration: false                            │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

The renderer loads the UI from `http://127.0.0.1:<ui-port>`; it never loads from
`file://`. That keeps the web app's relative `/api` requests same-origin, which
is also what keeps the session cookie `HttpOnly` and `SameSite=Strict`. The
preload bridge is deliberately tiny (`apps/desktop/src/ipc.ts`): startup status
and a retry action. No database URL, session secret, admin password or child
process environment crosses into the renderer.

## Data directory

Everything mutable lives under Electron `userData` and survives app upgrades:

```
<userData>/
  settings.json          # 0600: admin email/password, session secret, DB password
  runtime.json           # 0600: PIDs of the running children; removed on quit
  data/postgres/         # PostgreSQL cluster
  data/repositories/     # managed bare git repositories (ORBIT_REPOSITORY_ROOT)
  logs/                  # child process logs
```

`settings.json` is created on first run with random secrets and an admin account
(`admin@orbit.local`). The file is written atomically with owner-only
permissions. Environment overrides (`ORBIT_ADMIN_EMAIL`, `ORBIT_ADMIN_PASSWORD`,
`ORBIT_AGENT_MODE`) apply to the current launch but are never persisted back.
Delete `settings.json` to recreate local credentials (the existing database
keeps the old admin user, so delete the whole data directory for a full reset).

Migrations run automatically at every start (API startup applies them; the
desktop backend also runs the migration entrypoint before starting the API).

## Ports

All services bind to loopback only. Ports are selected from these preferred
starts, skipping anything already in use:

| Service            | Preferred | Override                      |
| ------------------ | --------- | ----------------------------- |
| API                | 3000      | `ORBIT_DESKTOP_API_PORT`      |
| Worker health      | 3001      | `ORBIT_DESKTOP_WORKER_PORT`   |
| PostgreSQL         | 55432     | `ORBIT_DESKTOP_POSTGRES_PORT` |
| UI origin (static) | ephemeral | managed internally            |

When an override is set the port is validated and a busy port fails with an
actionable error instead of being silently moved.

## Lifecycle

`DesktopBackend` (`src/backend.ts`) starts PostgreSQL, applies migrations,
starts the UI origin and then the API and worker through `ProcessSupervisor`
(`src/supervisor.ts`). On quit the supervisor stops children in reverse order
(`SIGTERM`, then `SIGKILL` after a timeout) and PostgreSQL is shut down last.
Crashing children restart with capped exponential backoff and surface a
`failed` status after the retry limit. Child processes run in their own process
group so quitting kills the whole tree, including any `fa` subprocess.

After a crash or `kill -9`, the next start reclaims the leftover children
(`src/recovery.ts`): it reads `runtime.json` and `postmaster.pid` and signals a
PID only when its `/proc` command line contains an expected absolute path of
this installation. It never trusts a bare PID, skips itself and unrelated
processes, and refuses to reclaim a still-running instance. PostgreSQL then
recovers the cluster from its WAL, so a forced restart does not lose data and
leaves no orphans.

## Development

```sh
npm install
npm run build -w @orbit/web          # the desktop UI origin serves apps/web/dist
npm run dev -w @orbit/desktop        # builds the Electron bundles and launches Electron
```

To use the Vite dev server instead of the built assets:

```sh
ORBIT_API_URL=http://127.0.0.1:3000 npm run dev -w @orbit/web
ORBIT_DESKTOP_DEV_SERVER_URL=http://127.0.0.1:5173 npm run dev -w @orbit/desktop
```

`ORBIT_DESKTOP_DEV_SERVER_URL` is only honoured in development; the production
window always loads the local UI origin. Electron's devtools are disabled when
the app is packaged.

## Packaging

```sh
npm run build -w @orbit/web
npm run package:desktop             # electron-builder: AppImage + deb
npm run package:desktop:dir         # unpacked directory, fastest inspection
npm run verify:desktop:artifact    # inspect release/ and write SHA256SUMS
```

`electron-builder.yml` ships the Electron bundles and backend resources
unpacked (`asar: false`): `embedded-postgres` resolves its native binaries
through `import.meta.url` and executes them as child processes, which cannot
work from inside an asar archive. `scripts/build-backend.mjs` bundles the
API/worker/migration entrypoints and the deterministic fake agent with esbuild,
and copies the SQL migrations, so the packaged app does not need backend
`node_modules`.

`scripts/desktop-artifact.mjs` inspects the real package (app files, extra
resources, the extracted AppImage and the deb file list), fails on missing
bundles or on settings/secrets/user data/sources, and writes `SHA256SUMS` plus
`reports/desktop-artifact.json`. See
[`docs/desktop-release.md`](../../docs/desktop-release.md) for installation,
upgrade, checksum and manual clean-VM instructions.

## Agent execution and the `fa` CLI

The deterministic fake agent (`ORBIT_AGENT_MODE=fake`, the default) works with
no external tools. Real agent runs (`ORBIT_AGENT_MODE=fa`) additionally require
the `fa` CLI on `PATH`; the desktop app does not bundle it. Set `ORBIT_FA_MODEL`,
optional `ORBIT_FA_PROVIDER`, and list the provider credential variable names in
`ORBIT_FA_CREDENTIAL_ENV` (for example `FPT_API_KEY`). The Electron process
forwards only those names and the `ORBIT_FA_*`/limit variables to the backend
child; the renderer and IPC never receive them. Stored `fa auth login`
credentials are not used because the agent runs with a workspace-local `HOME`.
See the real-agent section of
[`docs/release-runbook.md`](../../docs/release-runbook.md#real-fa-agent-separate-and-credentialed).

## Verification

| Check                                                               | Command                                     | Notes                                                                                                      |
| ------------------------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Unit tests (ports/supervisor/bootstrap/UI server/recovery/artifact) | `npm run test:desktop:unit`                 | No display or database needed.                                                                             |
| Headless backend smoke                                              | `npm run test:desktop`                      | Embedded PostgreSQL + API + worker + UI origin: full fake-agent workflow, upgrade restart, clean shutdown. |
| Bundled backend smoke                                               | `npm run test:desktop:bundled`              | Same path against the esbuild backend bundles used by the package.                                         |
| Forced-crash recovery                                               | `node scripts/desktop-smoke.mjs --recovery` | SIGKILLs a holder instance, then proves the next start reclaims orphans and keeps the data.                |
| Real Electron window (xvfb)                                         | `npm run test:desktop:window`               | Live renderer isolation, first run + upgrade persistence, graceful quit without orphans.                   |
| Packaged artifact inspection                                        | `npm run verify:desktop:artifact`           | Contents, forbidden files, AppImage extraction, deb listing, SHA256SUMS.                                   |
| Static checks                                                       | `npm run typecheck && npm run lint`         | Desktop sources are included.                                                                              |

The automated window checks run under `xvfb` (CI or a headless host), not on a
physical desktop; the manual clean-VM checklist in `docs/desktop-release.md` is
still required for a final sign-off. On a host without the Electron runtime
libraries, `xvfb-run` needs `libgtk-3`, `libnss3`, `libasound2`, `libgbm1` and
`libxss1` installed (or an extracted copy on `LD_LIBRARY_PATH`).
