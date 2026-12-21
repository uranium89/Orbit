# Physical graphical desktop session checklist (NOT RUN)

Purpose: prove the packaged desktop app on a real graphical Linux desktop session on a clean
installation, including upgrade persistence and recovery. The automated `xvfb` window checks in
[desktop-release.md](../desktop-release.md) are a proxy, not this checklist.

Status: **NOT RUN.** No physical graphical desktop session was available in this environment.

## Session record

| Field                                             | Value    |
| ------------------------------------------------- | -------- |
| Machine / VM (physical or clean VM)               |          |
| Distribution / desktop environment / session type |          |
| Display / scaling                                 |          |
| Orbit AppImage or deb version                     |          |
| Artifact SHA-256 verified against `SHA256SUMS`    | yes / no |
| Operator / date                                   |          |

## Install and first run

- [ ] Fresh installation with no previous Orbit data directory (`~/.config/Orbit` absent).
- [ ] `sha256sum -c SHA256SUMS` for the downloaded desktop artifact.
- [ ] Install the deb (`sudo apt install ./Orbit-<version>-amd64.deb`) **or** run the AppImage
      (`chmod +x ... && ./Orbit-<version>-x86_64.AppImage`; without FUSE use
      `--appimage-extract-and-run`).
- [ ] Launch from the desktop menu (deb) or the AppImage; the window opens with no error dialog.
- [ ] `~/.config/Orbit/settings.json` exists and is mode `0600`.
- [ ] Log in with the generated admin credentials; the UI loads and is usable at this display size.
- [ ] Create project/story, dispatch a fake-agent run, inspect the exact diff, approve, merge.
- [ ] Quit from the UI; no `Orbit`, API, worker or `postgres` process remains (`pgrep -af 'Orbit|postgres'`).

## Persistence and recovery

- [ ] Relaunch: the project and merged run are still listed.
- [ ] Force-kill the app (`kill -9 <pid>`), relaunch: data is intact and old children are reclaimed.
- [ ] Install the **new** version over the old one, relaunch: existing data is preserved and the
      merged run is still readable.
- [ ] Optional: restore a copied `userData` directory and confirm the app reads it.

## Evidence

- Screenshots must not show credentials, tokens, `.env` values or personal data; redact before
  attaching.
- Attach: version, checksum result, window screenshot, workflow run id, merged commit, process
  list after quit, upgrade persistence result.

## Sign-off

| Result                    | Notes |
| ------------------------- | ----- |
| PASS / FAIL / PARTIAL     |       |
| Findings / issues filed   |       |
| Evidence paths (redacted) |       |

**Product-owner sign-off:** ____________________ **Date:** __________
