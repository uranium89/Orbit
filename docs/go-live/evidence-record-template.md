# Rehearsal evidence record template

Copy this template into the go-live issue (or a linked document) for each rehearsal cycle. Record
only what was actually executed. Never paste credentials, `.env` values, provider tokens, cookies,
prompts, agent output or unredacted provider logs; reference a redacted report path instead.

## 1. Candidate and environment

| Field             | Value |
| ----------------- | ----- |
| Issue / milestone |       |
| Candidate version |       |
| Source commit     |       |
| Manifest tree     |       |
| Host / OS / CPU   |       |
| Node / npm        |       |
| Docker / Compose  |       |
| PostgreSQL        |       |
| `fa` version      |       |
| Operator          |       |
| Date              |       |

## 2. Rehearsal matrix

Record one row per scenario. Use `PASS`, `FAIL`, `PARTIAL` or `NOT RUN` and always give the real
command and evidence path.

| Scenario                  | Command | Environment | Result | Evidence | Residual risk |
| ------------------------- | ------- | ----------- | ------ | -------- | ------------- |
| Bundle checksums          |         |             |        |          |               |
| Manifest provenance       |         |             |        |          |               |
| Fresh-directory install   |         |             |        |          |               |
| Fake-agent acceptance     |         |             |        |          |               |
| Live `fa` acceptance      |         |             |        |          |               |
| Pre-approval merge denial |         |             |        |          |               |
| Backup + verify           |         |             |        |          |               |
| Restore                   |         |             |        |          |               |
| Upgrade                   |         |             |        |          |               |
| Rollback                  |         |             |        |          |               |
| Incident response         |         |             |        |          |               |
| Support bundle            |         |             |        |          |               |
| Capacity / performance    |         |             |        |          |               |
| Browser / accessibility   |         |             |        |          |               |
| Packaged desktop          |         |             |        |          |               |

## 3. Live provider run record

| Field                         | Value |
| ----------------------------- | ----- |
| Provider / model              |       |
| Paid or free tier             |       |
| Output mode (json / rpc)      |       |
| Credential variable name      |       |
| Credential source (no value)  |       |
| Run id                        |       |
| Status sequence               |       |
| Gates (id + status)           |       |
| Review status / reviewer      |       |
| Proposed commit               |       |
| Merged commit                 |       |
| Diff SHA-256                  |       |
| Duration                      |       |
| Provider errors / rate limits |       |
| Report path                   |       |

## 4. Findings and follow-ups

| Id  | Severity | Finding | Issue | Status |
| --- | -------- | ------- | ----- | ------ |
|     |          |         |       |        |

## 5. Residual-risk acceptance

| Risk | Description | Accepted by | Date | Rationale |
| ---- | ----------- | ----------- | ---- | --------- |
|      |             |             |      |           |

## 6. Recommendation and decision

- Recommendation (not the decision): GO / NO-GO / conditional
- Rationale:
- Blocking follow-up issues:
- Product-owner decision: **GO / NO-GO** (recorded by the product owner)
- Decision date and evidence links:
