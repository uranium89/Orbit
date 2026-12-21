# Physical clean-host installation checklist (NOT RUN)

Purpose: prove that a supported physical host (or a true clean VM) can install a release candidate
from the published artifacts using only [release-runbook.md](../release-runbook.md), then complete
the full workflow without undocumented manual fixes.

Status: **NOT RUN.** No clean physical host was available in this environment. The same-host
clean-directory drill is recorded in [release-candidate.md](../release-candidate.md); it is not a
substitute for this checklist.

## Host record

| Field                                        | Value |
| -------------------------------------------- | ----- |
| Host / VM type (physical or true clean VM)   |       |
| OS / kernel                                  |       |
| CPU / RAM / free disk                        |       |
| Docker Engine / Compose                      |       |
| Node.js / npm (for smoke/acceptance scripts) |       |
| Network / proxy                              |       |
| Orbit version / source commit                |       |
| Operator / date                              |       |

## Before installing (clean baseline)

- [ ] Host has no Orbit containers, images or volumes: `docker ps -a`, `docker images`, `docker volume ls`.
- [ ] Port 8080 (or the chosen `ORBIT_HTTP_PORT`) is free: `ss -ltnp`.
- [ ] No pre-existing Orbit data directory, `.env` or managed repositories.
- [ ] `git`, `curl`, `openssl`, Docker and the Compose v2 plugin are present.
- [ ] Record the baseline output (redacted) as evidence.

## Install and verify

- [ ] Download the release bundle (no build tree) and record its version.
- [ ] `sha256sum -c SHA256SUMS` -> every artifact OK. **Do not continue on a mismatch.**
- [ ] `node scripts/release.mjs verify --staging <bundle> --allow-ancestor` (source checkout) ->
      manifest provenance matches the documented revision.
- [ ] Copy `.env.example` to `.env`; generate URL-safe secrets with `openssl rand`.
      Never print or commit `.env`.
- [ ] `docker load -i orbit-images-<version>.tar`.
- [ ] `export ORBIT_RELEASE_VERSION=<version>` then
      `docker compose -f compose.yaml -f compose.release.yaml up --no-build -d`.
- [ ] `docker compose ps -a`: postgres/api/worker/web healthy, `migrate` exited 0.
- [ ] `npm run test:smoke`: readiness `{"status":"ready","database":"connected"}`, web 200,
      worker `fa` preflight `passed 7/7 checks`.
- [ ] Sign in at the web origin with the configured admin account.
- [ ] Run `npm run test:acceptance` -> report written, run reaches `MERGED` only after approval.
- [ ] Run `npm run test:performance` -> p95 < 300 ms, error rate < 1%.
- [ ] Run `npm run test:ui` and `npm run test:a11y` (desktop + phone viewport).
- [ ] `npm run verify:release` -> evidence report written.
- [ ] Take a backup (`docker compose --profile ops run --rm ops npm run db:backup`) and verify it.
- [ ] Check no secret appears in `git status`, shell history or any report.

## Sign-off

| Result                     | Notes |
| -------------------------- | ----- |
| PASS / FAIL / PARTIAL      |       |
| Undocumented fixes needed? |       |
| Evidence paths (redacted)  |       |
| Blocking issues filed      |       |

**Product-owner sign-off:** ____________________ **Date:** __________
