# Desktop release runbook: Orbit for Linux

Orbit Desktop is a self-contained Electron app. It runs embedded PostgreSQL,
the API, the worker and the web UI itself: no Docker, Compose or system
PostgreSQL is required.

- Supported target: Linux x86_64, AppImage and deb.
- Verified in automation on Ubuntu (GitHub Actions `ubuntu-latest`) under
  `xvfb`; a physical clean-VM/desktop session is still a manual checklist
  (see [Manual clean-VM checklist](#manual-clean-vm-checklist)).

## 1. Get the artifacts

Every CI run of the (non-blocking) `desktop` job publishes the
`desktop-linux-release` artifact containing:

```
Orbit-<version>-x86_64.AppImage
Orbit-<version>-amd64.deb
SHA256SUMS
desktop-artifact.json     # packaged-contents inspection + checksums
```

The blocking release-candidate workflow rebuilds these installers and includes
them in the `release-candidate-<version>` bundle (with the container images,
`MANIFEST.json`, `SHA256SUMS` and release notes) after running the packaged
AppImage window workflow under `xvfb`. Both artifacts are protected by
SHA-256 checksums and the recorded source provenance, not by a cryptographic
signature: no signing credential is configured.

Download it from the workflow run (Actions -> run -> Artifacts) or, once a
release exists, from its assets. Artifacts are kept for 14 days in CI and 90
days in the release workflow; attach them to a GitHub release to keep them:

```sh
gh release upload v<version> Orbit-<version>-x86_64.AppImage Orbit-<version>-amd64.deb SHA256SUMS
```

## 2. Verify the download

```sh
sha256sum -c SHA256SUMS
```

`SHA256SUMS` is written by `scripts/desktop-artifact.mjs` after inspecting the
actual AppImage and deb, so it matches the files in the same artifact.

## 3. Install or run

deb (installs to `/opt/Orbit` with a desktop entry):

```sh
sudo apt install ./Orbit-<version>-amd64.deb
```

AppImage:

```sh
chmod +x Orbit-<version>-x86_64.AppImage
./Orbit-<version>-x86_64.AppImage
# Without FUSE:
./Orbit-<version>-x86_64.AppImage --appimage-extract-and-run
```

## 4. First run

On first launch Orbit creates its data directory (Electron `userData`,
`~/.config/Orbit` unless `XDG_CONFIG_HOME` is set):

```
~/.config/Orbit/
  settings.json          # 0600: admin email/password, session secret, DB password
  runtime.json           # 0600: PIDs of the running children (removed on quit)
  data/postgres/         # embedded PostgreSQL cluster
  data/repositories/     # managed bare git repositories
  logs/                  # child process logs
```

The default account is `admin@orbit.local`. The generated password is in
`settings.json`:

```sh
jq -r .adminPassword ~/.config/Orbit/settings.json   # sensitive: do not paste into tickets
```

Environment overrides for the current launch only (never persisted):
`ORBIT_ADMIN_EMAIL`, `ORBIT_ADMIN_PASSWORD`, `ORBIT_AGENT_MODE`.

Then: log in -> create a project -> create a story -> dispatch a run -> wait
for gates/review -> approve -> merge. With the default fake agent this works
offline.

## 5. Upgrade

1. Back up first while Orbit is closed: copy the whole `~/.config/Orbit`
   directory (see [`operations-runbook.md`](./operations-runbook.md#desktop-app)).
2. Install the new AppImage/deb over the old one.
3. Start Orbit. `settings.json`, the PostgreSQL cluster, repositories and logs
   are reused; database migrations run automatically at startup.

If the new version cannot read the settings (for example the file was written
by a newer Orbit), the startup dialog names the file and tells you to upgrade
Orbit instead of deleting it. Deleting `settings.json` recreates credentials but
keeps the old database (and its admin user); deleting the whole directory is a
full reset.

## 6. Ports and conflicts

All services bind to loopback only.

| Service       | Preferred | Override                      |
| ------------- | --------- | ----------------------------- |
| API           | 3000      | `ORBIT_DESKTOP_API_PORT`      |
| Worker health | 3001      | `ORBIT_DESKTOP_WORKER_PORT`   |
| PostgreSQL    | 55432     | `ORBIT_DESKTOP_POSTGRES_PORT` |
| UI origin     | ephemeral | managed internally            |

If a preferred port is busy, the next free one is used. If you pin a port with
an override and it is busy, startup fails with a message naming the port and the
exact variable to change.

## 7. Crash recovery

Children run in their own process groups. A graceful quit stops the API and
worker (SIGTERM, then SIGKILL after a timeout) and PostgreSQL last. After a
crash or `kill -9`, the next start reads `runtime.json` and `postmaster.pid`,
reclaims only processes whose command line matches this installation, and lets
PostgreSQL recover from its WAL. Data is not corrupted by a forced restart, and
orphan processes are removed. If no Orbit window is open and startup still says
another instance is running, delete the stale `runtime.json` and retry.

## 8. Real `fa` agent

Real agent runs need the `fa` CLI on `PATH` and provider credentials. Orbit
forwards only the variables you name in `ORBIT_FA_CREDENTIAL_ENV` to the agent
child; the renderer never receives them. See
[`release-runbook.md`](./release-runbook.md#real-fa-agent-separate-and-credentialed).

## 9. Verification

| Check                                                                                       | Command                                               |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Desktop unit tests (ports, supervisor, bootstrap, UI server, recovery, artifact inspection) | `npm run test:desktop:unit`                           |
| Headless fake-agent workflow + upgrade restart + forced-crash recovery                      | `node scripts/desktop-smoke.mjs --bundled --recovery` |
| Real Electron window under xvfb (first run, upgrade, renderer isolation)                    | `npm run test:desktop:window`                         |
| Packaged AppImage window + full workflow                                                    | see `.github/workflows/ci.yml` `desktop` job          |
| Packaged contents and checksums                                                             | `npm run verify:desktop:artifact`                     |

The window checks verify, in the live renderer: the UI origin is
`http://127.0.0.1:<port>`, the app rendered, `require`/`process`/`module` are
undefined, the preload bridge exposes only `getStatus`/`onStatus`/`retry`, no
value from `settings.json` is visible, the proxied API is reachable, and a
graceful quit leaves no PostgreSQL process behind. The packaged runs repeat this
against the extracted AppImage `AppRun` and the deb payload with the full
login -> project/story -> run -> gates/review -> approval -> merge workflow.

## Manual clean-VM checklist

Not yet recorded: the automated checks run under `xvfb` in a VM/container, not
on a physical desktop. To sign off a release on a clean supported Linux
installation:

1. Fresh VM/desktop (no Node, Docker or PostgreSQL installed), network on.
2. `sha256sum -c SHA256SUMS`, install the deb (or run the AppImage).
3. Launch from the desktop menu (deb) or the AppImage; the window shows no
   error dialog and the UI loads.
4. First run: log in with the generated admin credentials; confirm
   `~/.config/Orbit/settings.json` is `0600`.
5. Create project/story, dispatch a run with the fake agent, inspect the diff,
   approve and merge.
6. Quit; confirm no `postgres`, API or worker process remains
   (`pgrep -af 'Orbit|postgres'`).
7. Relaunch; the project and merged run are still listed (upgrade persistence).
8. Force-kill the app (`kill -9 <pid>`), relaunch, and confirm the data is
   intact and the old children were reclaimed.
9. Repeat with the new version installed over the old one.

## Reproducibility

The source commit, package contents and inspection are deterministic: the same
commit produces the same file set and the same `desktop-artifact.json`
structure. The AppImage/deb archive bytes are not guaranteed to be identical
between builds because they embed build timestamps and compression state, so
each build publishes its own `SHA256SUMS`; compare the inspection report and
the source commit when validating a rebuild.
