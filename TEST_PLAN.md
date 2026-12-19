# Orbit vertical-slice test plan

## Scope

The first release must prove this flow on a Linux Docker Compose host: local login → create project and refined story → dispatch a `fa` run → isolated execution and streamed events → quality gates and diff evidence → human approval → merge/push. Agent-generated code and configuration are untrusted.

Thresholds: unit suite ≤ 10 seconds; smoke suite ≤ 60 seconds; overall statement coverage ≥ 80%; run-policy and run-state core coverage ≥ 90%; core mutation score ≥ 80%; local API p95 < 300 ms and error rate < 1% for the documented read-only load scenario.

| # | Type | Status | Command or artifact | Reason |
| --- | --- | --- | --- | --- |
| 1 | Unit tests | run | `npm run test:unit` | Domain policy, validation, JSONL parsing, redaction, and retry logic are new executable logic. |
| 2 | Component tests | run | `npm run test:component` | API, persistence, queue, and agent-runner boundaries require faked-edge component tests. |
| 3 | Functional tests | run | `npm run test:functional` | The vertical slice crosses API, database, worker, repository, and merge boundaries. |
| 4 | Contract tests | run | `npm run test:contract` | Public REST/OpenAPI DTOs, `.orbit.yml`, and the `fa` JSONL adapter are external contracts. |
| 5 | Acceptance tests | run | `npm run test:acceptance` | The stakeholder-approved login-to-merge flow has explicit business acceptance criteria. |
| 6 | Regression tests | covered | `npm run test:unit` | The initial commit has no bug history; merge-safety and state-transition tests form the initial permanent regression suite. |
| 7 | Smoke tests | run | `npm run test:smoke` | Compose boot, health, database connectivity, login, and project creation need a deployment go/no-go check. |
| 8 | Fuzz tests | run | `npm run test:fuzz` | `.orbit.yml`, request DTOs, and untrusted `fa` JSONL records are parser boundaries; seed corpus and 5-second time boxes are required. |
| 9 | Property-based tests | run | `npm run test:property` | Run transitions, retry ceilings, redaction, and JSONL framing have invariants beyond examples. |
| 10 | Mutation tests | run | `npm run test:mutation` | Merge authorization and run-state errors have a high correctness cost; target ≥ 80% on scoped core modules. |
| 11 | Formal verification | covered | `npm run test:property` and `docs/RUN_STATE_MACHINE.md` | No formal-tool dependency is justified for the first slice; exhaustive finite-state transition tests are the recorded alternative. |
| 12 | Static analysis | run | `npm run typecheck` | All application code is strict TypeScript; new high-severity type errors must fail CI. |
| 13 | Lint tests | run | `npm run lint && npm run format:check` | Source, configuration, and documentation are added and must have deterministic style checks. |
| 14 | Coverage tests | run | `npm run test:coverage` | Enforce ≥ 80% overall and ≥ 90% on core run policy/state modules; retain lcov and HTML reports. |
| 15 | Performance tests | run | `npm run test:performance` | The API has a 30-user target; verify the documented local read scenario at p95 < 300 ms and errors < 1%. |
| 16 | Benchmark tests | skip | none | No separate micro-hot-path or stored benchmark baseline exists; service-level SLO coverage is row 15. |
| 17 | Usability tests | run | `npm run test:a11y` and `docs/USABILITY.md` | Onboarding, dispatch, and approval are critical human tasks; run automated accessibility checks and provide the moderated-test script for customer sessions. |
| 18 | UI/UX tests | run | `npm run test:ui` | Exercise Chromium desktop/mobile flows, key states, keyboard operation, visual snapshots, and a Nielsen checklist. |
| 19 | Penetration tests | run | `npm run test:security && npm audit --audit-level=high` | Local authentication, project authorization, untrusted repository content, secrets, and network services require OWASP-focused tests on our own environment. |
| 20 | Threat modeling | run | `test -f THREAT_MODEL.md && npm run test:security` | Docker control, credentials, Git, LLM APIs, and generated commands create sensitive trust boundaries; every threat needs a test link or accepted residual risk. |

## Contract-first check

`npx vitest run tests/contract/liveness.spec.ts` must fail before `apps/api/src/app.ts` exists. It pins the public unauthenticated liveness contract without requiring a database. The existing `npx vitest run tests/domain/run-policy.spec.ts` remains the central safety regression: passed automated gates and independent agent review do not permit a merge without explicit human approval.

## Real-artifact evidence

Verification must include a running Compose deployment, an HTTP health response, and a browser-driven vertical slice using the deterministic fake agent. A separate adapter contract must invoke real `fa --mode json`/`--mode rpc` argument construction without requiring paid model calls; live model execution is an explicitly credentialed follow-up check, not a fabricated result.
