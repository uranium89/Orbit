# AGENTS.md

Orbit is a local-first "software factory": a refined story is dispatched to the `fa` coding agent, runs in an isolated worker, streams events, passes quality gates, and merges only after explicit human approval.

## Layout

- `apps/api` — Fastify REST API: cookie sessions, project/story/run routes, approval and merge endpoints.
- `apps/web` — React 19 + Vite UI.
- `apps/worker` — consumes queued runs, spawns `fa` (or the deterministic fake agent), parses JSONL, persists and streams redacted events.
- `packages/core` — pure domain: run state machine, run policy, JSONL parsing, redaction, review. Start here for invariants.
- `packages/contracts` — REST DTOs (zod), OpenAPI document, `.orbit.yml` schema.
- `packages/database` — pg store, migrations, managed git repositories.
- `tests/` — grouped by type (`domain/`, `unit/`, `component/`, `contract/`, `functional/`, `fuzz/`, `property/`, `security/`), not colocated with source. `TEST_PLAN.md` is the canonical test matrix; don't invent test types.

## Commands

- `npm run verify` — full local gate (lint, typecheck, all backend suites, coverage, mutation, audit); mirrors CI, run it before declaring work done.
- `npm run typecheck` / `npm run lint` / `npm run format:check` — static gates; TS is strict with `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`.
- `npm run test:unit` — fastest loop (`tests/unit` + `tests/domain`); must stay ≤ 10 s.
- `npx vitest run tests/domain/run-policy.spec.ts` — single suite.
- `npm run test:contract` — includes the `fa` adapter contract; no live model call needed.
- `npm run test:component` / `test:functional` / `test:security` — need Docker: testcontainers starts PostgreSQL.
- `npm run test:ui` / `test:a11y` — Playwright (Chromium desktop + Pixel 7); require the Compose stack at `http://127.0.0.1:8080`.
- Dev servers: `npm run dev` (api + worker + web concurrently), or `npm run dev -w @orbit/api`.

Gotchas:

- ESM-only, Node >= 22.19. API and worker run TypeScript directly with `node src/server.ts` (no build step); relative imports must keep the `.ts` extension (`allowImportingTsExtensions`). The web app is the only Vite build.
- `fa` is the `pi` coding CLI. The adapter invokes it as `fa --mode json|rpc --print --no-session <prompt>` and strips secrets from the child environment before spawning — don't pass config or credentials into agent processes.

## Non-negotiables

- Merge is fail closed: passed gates and independent agent review NEVER allow a merge without explicit human approval. `tests/domain/run-policy.spec.ts` is the central regression suite — keep it passing and extend it for authorization changes.
- Agent-generated code and configuration are untrusted: parse `fa` JSONL defensively (`packages/core/src/jsonl.ts`) and redact secrets before persisting or displaying (`packages/core/src/redaction.ts`).
- Never commit credentials; `.env.example` holds placeholders only.

## Working conventions

- The orchestrating agent is the product owner and decides scope; implementation decisions are delegated to `fa` (`pi` CLI). Typical invocation: `fa --print --no-session --model opencode-go/subq-savant-1.4-free "<task>"`.
- Work is tracked as GitHub issues; the MVP milestone is closed, open new issues for new work.
- Per issue: branch from `origin/main` → PR linked to the issue (`Closes #N`) → update the issue status → merge only when CI is green. Head branches auto-delete on merge.
- CI (`.github/workflows/ci.yml`) is the merge gate: the aggregate `ci-required` check must pass.
- Keep `AGENTS.md` out of unrelated issue commits; update it in its own PR.
