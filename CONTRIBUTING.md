# Contributing

Thank you for helping improve INFINYX / RINOVYX. The repository has multiple historical, feature, audit and integration branches, so branch selection and exact-commit evidence matter.

## Before changing code

Read the [branch and pull-request lifecycle inventory](docs/operations/BRANCH-AND-PR-LIFECYCLE.md) before creating, retargeting, archiving, or deleting a branch. No branch should be deleted solely because it has no open PR.

1. Read the [engineering documentation index](docs/README.md) and the relevant architecture/security contract.
2. Check the current open pull requests and confirm the intended base branch. Do not assume `main` contains the newest RINOVYX implementation.
3. Record the exact base SHA and keep the change focused. Do not force-push, rebase, retarget, or delete shared branches without checking their PR dependencies.
4. Do not treat a design document, route, migration, or green test as proof that a feature is enabled or production-ready.

## Local verification

Use Node.js 22.12 or newer:

```sh
nvm use
npm ci
npm run typecheck
npm run build
npm test
npm run test:process
npm run db:migrate:check
```

PostgreSQL and Keycloak integration suites require explicitly configured disposable test services. Never point them at production or shared customer databases.

## Database migrations

- Never edit a migration that may already have been applied to a persistent database.
- Add a new forward-only migration with a unique, increasing numeric prefix.
- Validate migration syntax and naming with `npm run db:migrate:check`.
- Test both fresh installation and upgrade from the supported historical baseline in disposable PostgreSQL.
- Verify rerun/idempotency behavior and rollback/recovery limits.
- Do not run a migration against a persistent environment as a way to make CI pass.

## Security and privacy

- Never commit secrets, credentials, private keys, customer data, database files, or unredacted logs.
- Preserve tenant isolation, least-privilege database roles, authorization checks, audit evidence and fail-closed behavior.
- Add negative tests for unauthorized and cross-tenant access when changing protected routes or persistence.
- Do not enable external payment, settlement, AI-provider, messaging, advertising, or deployment side effects as part of an unrelated change.

## Pull requests

Use the repository pull-request template. State the purpose, affected boundaries, exact base/head SHAs, tests actually run, migration impact, and any security or operational implications. Distinguish tests run locally from GitHub Actions results.

A pull request does not by itself authorize production deployment, real-money movement, provider activation, customer-data onboarding, or public exposure.
