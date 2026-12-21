# Bounded beta capacity and provider envelope

Status (2026-12-21): **bounded envelope, not a capacity study.** This document summarizes
measurements that already exist in the repository; no new paid or high-volume provider experiment
was run for [#55](https://github.com/uranium89/Orbit/issues/55).

## Measured evidence (existing)

| Evidence                                     | Source                                                                                                 | Measurement                                                                                                                               |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 30-user read-only load, rc.7                 | `reports/performance.json` (gitignored), summarized in [release-candidate.md](../release-candidate.md) | 30 connections, 10 s per endpoint: p95 upper bound **184 ms** (limit 300), error rate **0.00%**, 13,285 requests, **1,287.7 req/s**       |
| 30-user read-only load, MVP release evidence | [release-evidence.md](../release-evidence.md)                                                          | p97.5 **132 ms**, 0.00% errors, 20,909 requests, **2,090.9 req/s**                                                                        |
| 30-user read-only load, rc.3 rehearsal       | [go-live-rehearsal.md](../go-live-rehearsal.md)                                                        | p95 upper bound **179 ms**, 0.00% errors, **1,588 req/s**                                                                                 |
| Packaged live `fa` acceptances               | [release-runbook.md](../release-runbook.md), [release-candidate.md](../release-candidate.md)           | Free model `opencode-go/subq-savant-1.4-free`: rc.3 ~45 s, rc.4 ~84 s, rc.5 ~57 s, rc.6 ~31 s, rc.7 ~79 s; all passed with human approval |
| Source-stack `fa` rehearsal                  | [go-live-rehearsal.md](../go-live-rehearsal.md)                                                        | 4 attempts: 2 failed (agent/story quality, not provider), 2 passed in 54-60 s; ~113k streamed tokens on one run; cost $0 (Free)           |
| Host used for all runs                       | release docs                                                                                           | Linux x86_64, 2 vCPU, 7.7 GiB RAM, single host                                                                                            |
| Worker model                                 | `apps/worker/src/server.ts`                                                                            | one worker process claims and executes one run at a time                                                                                  |

No recorded run observed a provider rate limit, quota rejection or paid charge. That is a
statement about a handful of Free-model interactions, not about quota or cost behavior in general.

## Envelope supported by that evidence

| Dimension                  | Supported for the controlled beta             | Basis / not claimed                                                                          |
| -------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Concurrent read-only users | **up to 30**                                  | Three measured runs at 30 connections on 2 vCPU; p95 stayed under 300 ms                     |
| API error rate             | **< 1%** at that load                         | 0.00% measured; the gate fails above 1%                                                      |
| Worker instances           | **1**                                         | Single-worker deployment; no multi-worker test                                               |
| Concurrent agent runs      | **1 per worker**                              | Worker loop processes one claimed run at a time; concurrent agent load was never benchmarked |
| Provider/model             | **one configured provider/model at a time**   | Free model observed; other providers and paid tiers are unproven (`RR-7`)                    |
| Provider spend             | **no paid-spend claim**                       | Only Free-tier runs recorded (cost $0); quota exhaustion and throttling behavior unknown     |
| Deployment topology        | **single host, Compose or desktop**           | No HA, clustering or multi-host claim                                                        |
| Host size                  | **2 vCPU / 7.7 GiB validated**                | Larger or smaller hosts are unmeasured                                                       |
| Run duration               | observed **31-84 s** for packaged acceptances | `ORBIT_RUN_TIMEOUT_MS` default 120 s, supported up to 600 s                                  |
| Data size / retention      | **not characterized**                         | Drill datasets were small; backup/restore time grows with database and Git volume            |
| Soak / uptime              | **not measured**                              | No multi-day soak or leak test                                                               |

## Outside the envelope

Anything beyond the rows above should be treated as unsupported for the beta, in particular:
more than 30 concurrent read-only users, more than one worker, multiple simultaneous agent runs,
paid or high-volume provider use, multi-host/HA, very large repositories or databases, and
long-running soak tests.

## What would broaden it (NOT RUN)

- [ ] Paid-provider quota/cost run with a recorded budget and rate-limit behavior.
- [ ] Concurrent agent-run load test against one and several workers.
- [ ] Multi-day soak with memory, disk and queue-freshness measurements.
- [ ] Large-database/large-repository backup and restore timing.
- [ ] A second host size or a multi-host deployment.

These are deliberately not claimed. Until they are run, [launch-readiness.md](../launch-readiness.md)
and the release notes must describe the beta within this envelope.
