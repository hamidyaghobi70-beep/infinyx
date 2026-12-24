# RINOVYX Neon staging migrations

This procedure targets only the dedicated Neon branch `rinovyx-staging-free-20261216`, project `still-star-62000138`, database `rinovyx_test`. It is not production and must never contain production data.

## One-time repository configuration

Create a GitHub Actions repository secret named `RINOVYX_STAGING_DATABASE_URL`.

Use the connection string for the existing dedicated migration role `rinovyx_migrator` on the Neon staging branch, database `rinovyx_test`, with TLS enforced by `sslmode=require`. Do not use the main branch, a production endpoint, or the application login. Never put the value in source code, issues, pull requests, or chat messages.

GitHub path: Settings → Secrets and variables → Actions → New repository secret.

The workflow validates the PostgreSQL scheme, Neon endpoint, exact database name, migration role name, and TLS mode before opening a database connection. It does not print the connection string.

## Run the Neon staging migration

1. Open the repository's Actions tab.
2. Select **RINOVYX Neon Staging Migrations**.
3. Choose **Run workflow** and select `integration/rinovyx-v1-staged-finance-20261222`.
4. Review the run result. The workflow applies migrations using the repository's official `npm run db:migrate:up`, checks the complete ordered migration ledger, and verifies a second run is a no-op.

The workflow is manual-only and is guarded to the exact candidate branch. It does not deploy the application, alter `main`, touch production, or create paid resources. If it fails, do not retry blindly; inspect the first failing migration and database state before deciding on a repair.

## PostgreSQL 17 rehearsal

The separate **RINOVYX PostgreSQL 17 Migration Rehearsal** workflow uses a disposable PostgreSQL service inside GitHub Actions. It validates the migration chain independently, but it is not evidence that migrations have been applied to Neon.

## Current known staging state

The Neon staging branch exists, but the application schema and migration ledger have not yet been installed there. The workflow derives the expected ordered migration ledger from the exact checked-out branch at runtime; it does not rely on a hard-coded migration count. The disposable PostgreSQL rehearsal and the Neon staging run remain separate validations. A successful PostgreSQL rehearsal does not replace the Neon staging run.
