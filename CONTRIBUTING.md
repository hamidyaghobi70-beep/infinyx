# Contributing to RINOVYX

This repository contains the RINOVYX engineering workstream. The GitHub repository slug remains `infinyx` for continuity.

## Before making a change

1. Read the root README, the relevant domain documentation and the current implementation tracker.
2. Confirm the target branch and exact base commit. The default branch, active V1 branch and release/integration branches may represent different snapshots.
3. Search for an existing issue or pull request before creating duplicate work.
4. Keep the change focused. Do not combine unrelated refactors, formatting churn or dependency upgrades with a functional change.
5. Never overwrite another contributor's work. Refresh the branch and inspect its diff before updating it.

## Engineering expectations

- Use the Node.js version declared by `package.json` (currently Node.js 22.12 or later).
- Preserve TypeScript strictness and existing module/domain boundaries.
- Validate external input at system boundaries; keep authorization, tenant scoping and domain validation explicit.
- Keep secrets, tokens, personal data and real customer/payment evidence out of source control, fixtures, logs and pull-request output.
- Treat AI/agent output as untrusted input, not as authorization to perform privileged actions.
- Keep financial calculations deterministic, auditable and idempotent. Do not represent seller-reported payment evidence as verified bank settlement.
- Add or update tests for behavior changes, including denial and failure paths where security boundaries are involved.
- Keep migrations forward-safe and test them against disposable PostgreSQL databases. Never run migration commands against production or shared databases as part of ordinary development.
- Do not weaken a test assertion merely to make a failing test pass. Correct the implementation or explain and approve a legitimate contract change.
- Document operational prerequisites and any capability that remains disabled, unprovisioned or dependent on an external provider.

## Local verification

From the repository root, after reviewing the scripts and environment requirements:

```bash
npm ci
npm run typecheck
npm run build
npm test
npm run test:process
npm run db:migrate:check
```

PostgreSQL and Keycloak integration tests require disposable local test infrastructure. Follow the relevant test documentation and never point them at production.

## Pull request requirements

Every pull request should state:

- the problem and intended outcome;
- the exact base/target branch and scope;
- material implementation decisions and security/privacy implications;
- tests run and their exact commit SHA;
- migrations, configuration, provider access or deployment effects;
- known limitations and follow-up work.

Use the repository pull-request template. Keep the PR draft until its scope, tests and review evidence are complete. A green check on a different commit or branch is not evidence for the current head.

## Governance and release boundaries

A pull request does not authorize merging, release, deployment, production database changes, financial operations, external communications or provider provisioning. Those actions require the applicable project-owner approval and release gates. Do not delete branches or close historical pull requests as a substitute for review; establish ownership and purpose first.
