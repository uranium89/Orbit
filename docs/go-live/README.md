# Go-live evidence index (issue #55)

This directory holds the evidence and operator checklists prepared for
[#55](https://github.com/uranium89/Orbit/issues/55). The GO/NO-GO decision remains with
[#29](https://github.com/uranium89/Orbit/issues/29).

| Gap                                       | Status in this environment                                                                                                                                                               | Document / evidence                                                              |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Two-version upgrade and rollback          | **DONE, bounded**: rc.5 -> rc.6 -> rc.5 with real data, backup, restore, application reads and Git integrity. Same migration set, so a migration-boundary rollback is still unproven.    | [two-version-rollback-drill.md](./two-version-rollback-drill.md)                 |
| Artifact signing                          | **NOT RUN**: no signing identity or tooling (0 GPG keys, no cosign/minisign/debsign, no signing env vars). Checksum + provenance verification passed; exact operator procedure prepared. | [signing-status.md](./signing-status.md)                                         |
| Provider / capacity envelope              | **BOUNDED from existing evidence**, no new paid or high-volume runs.                                                                                                                     | [beta-capacity-envelope.md](./beta-capacity-envelope.md)                         |
| Physical clean-host install               | **NOT RUN**: checklist prepared.                                                                                                                                                         | [physical-host-install-checklist.md](./physical-host-install-checklist.md)       |
| Physical graphical desktop session        | **NOT RUN**: checklist prepared.                                                                                                                                                         | [physical-desktop-session-checklist.md](./physical-desktop-session-checklist.md) |
| Moderated usability / external onboarding | **NOT RUN**: session record template prepared; no participants.                                                                                                                          | [usability-session-record-template.md](./usability-session-record-template.md)   |

Also referenced: the rehearsal record template [evidence-record-template.md](./evidence-record-template.md),
[release-runbook.md](../release-runbook.md), [operations-runbook.md](../operations-runbook.md),
[desktop-release.md](../desktop-release.md) and [usability-review.md](../usability-review.md).

Nothing here publishes a release, creates a tag or closes #29 or #55.
