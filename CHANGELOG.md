# Changelog

All notable changes to Orbit are documented here. Entries are generated from conventional commits by `npm run release:prepare`; the release notes are generated from the manifest by `npm run release:manifest`.

## 0.1.0-rc.2 - 2026-12-20

### Features

- **release:** compose runbook and end-to-end acceptance evidence (#9) (0eb9d61)
- **ops:** add observability, support bundle and incident runbook (#27) (12f9b6f)
- **runs:** run state machine, transition audit, dispatch queue and retries (#4) (2791c1b)
- **projects:** project/story retrieval and .orbit.yml contract (#3) (6c2a0b1)
- **merge:** quality gates, review evidence and human-approved merge (#6) (6c6435c)
- **auth:** enforce project membership authorization (#2) (8197cf0)
- **web:** responsive login-to-approval workflow with browser and a11y tests (#7) (82f0576)
- **release:** cut and validate release candidates from artifacts (#28) (83bca5e)
- bootstrap deployable monorepo and compose stack (#1) (#10) (a08e293)
- **worker:** isolate agent execution and harden event streaming (#5) (a6bf98b)
- **desktop:** verify and release the Electron desktop artifact (#26) (b2f5c94)
- **desktop:** self-contained Electron app with embedded PostgreSQL backend (#21) (ea56644)

### Bug fixes

- **release:** accept dotfile artifacts and list desktop artifacts once (#28) (6276080)
- **desktop:** surface Electron stderr when the window smoke times out (#26) (671c174)
- **desktop:** pin electron version for electron-builder (#21) (b96e410)
- **api:** bound mutations, not read-only load, per user (#25) (ffa4d2b)

### Performance

- **web:** keep upstream connections alive and report status codes (#8) (883b902)

### Documentation

- add AGENTS.md for agent onboarding (a4bb67f)

### CI

- enforce quality, coverage, mutation and security gates (#8) (1687aed)
- run the API acceptance flow in the deployment job (#8) (68a4ff9)
- **desktop:** install the Electron binary before the window checks (#26) (7647b9b)
- **desktop:** return to the workspace root before the packaged window smoke (#26) (c38ef6b)
- **desktop:** diagnose the Electron window smoke on the runner (#26) (debd5b3)

### Tests

- **ui:** wait out the login rate-limit window on throttled login (#8) (c227819)

### Chores

- **release:** v0.1.0-rc.1 (0b4a428)
- checkpoint before fa milestone implementation (85009c5)

### Other

- Make real fa agent runs production-ready (#23) (2b03635)
- Initial commit (5fb9430)
- Add backup, restore, upgrade and rollback operations (#24) (8815d98)
- Harden production ingress and close security test gaps (#25) (8c1c9b4)

## 0.1.0-rc.1 - 2026-12-20

### Features

- **release:** compose runbook and end-to-end acceptance evidence (#9) (0eb9d61)
- **ops:** add observability, support bundle and incident runbook (#27) (12f9b6f)
- **runs:** run state machine, transition audit, dispatch queue and retries (#4) (2791c1b)
- **projects:** project/story retrieval and .orbit.yml contract (#3) (6c2a0b1)
- **merge:** quality gates, review evidence and human-approved merge (#6) (6c6435c)
- **auth:** enforce project membership authorization (#2) (8197cf0)
- **web:** responsive login-to-approval workflow with browser and a11y tests (#7) (82f0576)
- **release:** cut and validate release candidates from artifacts (#28) (83bca5e)
- bootstrap deployable monorepo and compose stack (#1) (#10) (a08e293)
- **worker:** isolate agent execution and harden event streaming (#5) (a6bf98b)
- **desktop:** verify and release the Electron desktop artifact (#26) (b2f5c94)
- **desktop:** self-contained Electron app with embedded PostgreSQL backend (#21) (ea56644)

### Bug fixes

- **desktop:** surface Electron stderr when the window smoke times out (#26) (671c174)
- **desktop:** pin electron version for electron-builder (#21) (b96e410)
- **api:** bound mutations, not read-only load, per user (#25) (ffa4d2b)

### Performance

- **web:** keep upstream connections alive and report status codes (#8) (883b902)

### Documentation

- add AGENTS.md for agent onboarding (a4bb67f)

### CI

- enforce quality, coverage, mutation and security gates (#8) (1687aed)
- run the API acceptance flow in the deployment job (#8) (68a4ff9)
- **desktop:** install the Electron binary before the window checks (#26) (7647b9b)
- **desktop:** return to the workspace root before the packaged window smoke (#26) (c38ef6b)
- **desktop:** diagnose the Electron window smoke on the runner (#26) (debd5b3)

### Tests

- **ui:** wait out the login rate-limit window on throttled login (#8) (c227819)

### Chores

- checkpoint before fa milestone implementation (85009c5)

### Other

- Make real fa agent runs production-ready (#23) (2b03635)
- Initial commit (5fb9430)
- Add backup, restore, upgrade and rollback operations (#24) (8815d98)
- Harden production ingress and close security test gaps (#25) (8c1c9b4)
