# Moderated usability session record (template, NOT RUN)

Use one copy per participant. The task script, moderation rules, observation prompts and severity
scale are in [usability-review.md](../usability-review.md); this form only records a session.
Participants are identified by a code, never by name or employer.

Status: **NOT RUN.** No moderated session, and no external/controlled-beta participant, was
available in this environment. The automated browser workflow remains the proxy.

## Session metadata

| Field                                                  | Value                |
| ------------------------------------------------------ | -------------------- |
| Session id / participant code                          |                      |
| Participant type (internal / external controlled beta) |                      |
| Date / start time / duration                           |                      |
| Facilitator / observer                                 |                      |
| Orbit version / source commit                          |                      |
| Deployment (Compose URL or desktop app)                |                      |
| Viewport (desktop 1280x720 / phone 412x839)            |                      |
| Browser / OS                                           |                      |
| Consent read and recorded                              | yes / no             |
| Prior Orbit experience                                 | none / some / expert |

## Task results

Record success (unaided / hinted / failed), time, hints, errors and a short quote for each task.

| Task | Prompt (short)                   | Success | Time | Hints | Errors / hesitation | Quote | Screenshot |
| ---- | -------------------------------- | ------- | ---- | ----- | ------------------- | ----- | ---------- |
| T1   | Sign in and explain the product  |         |      |       |                     |       |            |
| T2   | Create project and story         |         |      |       |                     |       |            |
| T3   | Dispatch and follow the run      |         |      |       |                     |       |            |
| T4   | Connection dropped / failure     |         |      |       |                     |       |            |
| T5   | What will change before approval |         |      |       |                     |       |            |
| T6   | Approve, then decide on merge    |         |      |       |                     |       |            |
| T7   | Colleague without access         |         |      |       |                     |       |            |
| T8   | Keyboard-only T1-T3              |         |      |       |                     |       |            |

## Debrief

1. Most confusing moment:
2. What did you expect approval to do?
3. How did you know the run was still working or had stopped?
4. Would you trust this page to merge on your behalf? Why?

## Nielsen heuristic ratings (0-4)

| Heuristic                         | Rating | Evidence (quote / timestamp / screenshot) |
| --------------------------------- | ------ | ----------------------------------------- |
| Visibility of system status       |        |                                           |
| Match with the real world         |        |                                           |
| User control and freedom          |        |                                           |
| Consistency and standards         |        |                                           |
| Error prevention                  |        |                                           |
| Recognition over recall           |        |                                           |
| Flexibility and efficiency        |        |                                           |
| Aesthetic and minimalist design   |        |                                           |
| Recognize and recover from errors |        |                                           |
| Help and documentation            |        |                                           |

## Findings

| Id  | Severity (1-4) | Heuristic | Evidence | Recommendation | Issue |
| --- | -------------- | --------- | -------- | -------------- | ----- |
|     |                |           |          |                |       |

Exit criteria: no severity 3-4 finding remains for T1-T6 on both viewports without an owner and an
issue number.

## Session decision

- Decision: ship / ship with follow-ups / re-test
- Summary:
- Blockers:
- Follow-up issues:

**Facilitator:** ____________________ **Date:** __________
