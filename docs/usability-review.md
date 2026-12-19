# Moderated usability test: login to approval

Issue #7 adds the browser workflow a person uses to move a refined story from
dispatch to a human decision. This script is the moderated review that
complements the automated Playwright and axe checks. It is written for a
facilitator and one participant at a time, on the local fake-agent stack, and
must never use production data or real credentials.

## Goal and research questions

1. Can someone complete login → project/story → dispatch → monitoring → approval
   without asking for undocumented API calls or developer help?
2. Do retries, failures, reconnects and a pending approval stay understandable?
3. Is the exact diff and the consequence of approval visible _before_ the
   decision, and is the merge action clearly separate?
4. Does the layout remain usable on a phone-sized viewport and with a keyboard?

## Preparation

- Start the stack with the deterministic fake agent:
  `docker compose up --build -d` (or point `ORBIT_BASE_URL` at an existing stack).
- Create a fresh, empty project for the participant. Do not pre-create the story.
- Give the participant the local admin login from `.env` (never a real secret).
- Use a phone-sized browser profile for half of the sessions and desktop for the
  other half. Record the viewport size.
- Read the consent line, ask the participant to think aloud, and remind them
  that you are testing the product, not them.

## Moderation rules

- Ask the task, not the interface: never say "click the blue button".
- Stay quiet for 10 seconds when the participant hesitates.
- If they ask how to do something, answer with a question: "What would you try?"
- Record the timestamp and the screen where each comment happens.
- Stop a task after 5 minutes or if the participant is visibly frustrated.

## Tasks

| #   | Task prompt                                                                                         | Success signal                                                                  |
| --- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| T1  | "Sign in and tell me what this product is for."                                                     | Reaches Projects; can explain the factory in their own words.                   |
| T2  | "Create a project for your team and add a story you would dispatch."                                | Project and story appear without a reload or a developer call.                  |
| T3  | "Start the run and follow it until Orbit says it needs you."                                        | Finds Dispatch, watches the timeline, notices the connection state.             |
| T4  | "Something went wrong or the connection dropped. What is Orbit telling you, and what would you do?" | Reads the retry/failure notice; knows the last state is kept and can retry.     |
| T5  | "Before you approve: what exactly will change, and what happens after you approve?"                 | Opens the diff, states the commit, knows approval does not merge.               |
| T6  | "Approve the run, then decide whether to merge it."                                                 | Approves, then consciously acknowledges the merge consequence.                  |
| T7  | "Imagine you are a colleague without access to this project. What should you see?"                  | Expects no privileged controls or data, only an access message.                 |
| T8  | Keyboard-only pass of T1–T3.                                                                        | Skip link, forms, dispatch and approval are reachable; focus is always visible. |

## Observation sheet

For each task record: start/end time, success (unaided / hinted / failed),
errors, hesitation, the participant's exact words, and the screenshot path.
After the session ask:

1. What was the most confusing moment?
2. What did you expect approval to do?
3. How did you know the run was still working or had stopped?
4. Would you trust this page to merge on your behalf? Why?

## Nielsen heuristic checklist

Rate each heuristic 0–4 and attach evidence (quote, timestamp, screenshot):

- [ ] **Visibility of system status** — run status, attempt, connection and last update are obvious.
- [ ] **Match with the real world** — "story", "run", "gate", "review", "approval" mean what users expect.
- [ ] **User control and freedom** — sign out, back links, retry, and no accidental merge.
- [ ] **Consistency and standards** — links look like links, disabled actions explain why.
- [ ] **Error prevention** — merge needs an explicit acknowledgement; stale approval is refused.
- [ ] **Recognition over recall** — blockers, commit, gates and review are on the same screen.
- [ ] **Flexibility and efficiency** — keyboard access, skip link, compact evidence.
- [ ] **Aesthetic and minimalist design** — untrusted output is readable but not overwhelming.
- [ ] **Help users recognize and recover from errors** — plain-language errors with a next step.
- [ ] **Help and documentation** — the approval consequence text and README answer "what now?".

## Severity scale and exit criteria

Severity: 1 cosmetic, 2 minor, 3 major (blocks a task), 4 critical (wrong or unsafe
decision). The issue is done when no severity 3–4 findings remain for T1–T6 on
both viewports, and every remaining finding has an owner and an issue number.

## Report template

```
Session: date, viewport, facilitator, participant code (no names)
Summary: one paragraph
Task results: T1..T8 success/time/hints
Findings: id | severity | heuristic | evidence | recommendation | issue
Nielsen ratings: 10 rows
Decision: ship / ship with follow-ups / re-test
```
