# RINOVYX Neon staging migrations

This procedure targets only the dedicated Neon branch `rinovyx-staging-free-20261216`, project `still-star-62000138`, database `rinovyx_test`. It is not production and must never contain production data.

## One-time repository configuration

Create a GitHub Actions repository secret named `RINOVYX_STAGING_DATABASE_URL`.

Use the raw connection URI for the existing dedicated migration role `rinovyx_migrator` on the Neon staging branch, database `rinovyx_test`, with TLS enforced by `sslmode=require`. Paste only the URI itself: do not add `DATABASE_URL=`, wrapping quotes, shell commands, or extra text. Do not use the main branch, a production endpoint, or the application login. Never put the value in source code, issues, pull requests, or chat messages.

GitHub path: Settings → Secrets and variables → Actions → New repository secret.

The workflow validates the PostgreSQL scheme, Neon endpoint, exact database name, migration role name, TLS mode, and the migration role's `CREATE` permission on `public` before applying migrations. The dedicated role must have `CREATE` on the staging database's `public` schema; this permission has been prepared on the dedicated staging branch. The workflow never prints the connection string and gives a sanitized error if the secret is not a valid URI.

## Run the Neon staging migration

Before this workflow is merged into the repository's default branch, GitHub does not expose its `workflow_dispatch` button. For the pre-merge staging run, the candidate branch has a guarded push trigger: update `.github/ops/run-neon-staging-migrations.trigger` and use a commit message containing `[run-neon-staging-migrations]`. The workflow still checks the exact candidate branch, the dedicated endpoint, database, role, TLS, and schema permission before applying anything. After it is available on the default branch, it can also be started from Actions → **RINOVYX Neon Staging Migrations** → **Run workflow**.

The workflow applies migrations using the repository's official `npm run db:migrate:up`, checks the complete ordered migration ledger, and verifies a second run is a no-op. It does not deploy the application, alter `main`, touch production, or create paid resources. If it fails, do not retry blindly; inspect the first failing migration and database state before deciding on a repair.

## PostgreSQL 17 rehearsal

The separate **RINOVYX PostgreSQL 17 Migration Rehearsal** workflow uses a disposable PostgreSQL service inside GitHub Actions. It validates the migration chain independently, but it is not evidence that migrations have been applied to Neon.

## Current known staging state

The Neon staging branch exists, but the application schema and migration ledger have not yet been installed there. The workflow derives the expected ordered migration ledger from the exact checked-out branch at runtime; it does not rely on a hard-coded migration count. The disposable PostgreSQL rehearsal and the Neon staging run remain separate validations. A successful PostgreSQL rehearsal does not replace the Neon staging run.
