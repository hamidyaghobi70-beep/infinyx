# RINOVYX free Neon staging database

This procedure uses the dedicated Neon branch `rinovyx-staging-free-20261216` in the existing free Neon project. It is not production and must never be used for production data.

## One-time repository configuration

Add a GitHub Actions repository secret named `RINOVYX_STAGING_DATABASE_URL`.

The value must be the **owner connection string for the dedicated Neon branch** `rinovyx-staging-free-20261216`, database `rinovyx_test`, with TLS enforced (`sslmode=require`). Do not use the application role URL, the Neon main branch URL, or any production URL. Do not put the value in source code, issues, pull requests, or chat messages.

GitHub path: Settings → Secrets and variables → Actions → New repository secret.

## Run

After this workflow is merged into `integration/rinovyx-v1-staging-complete-20261214`, run **RINOVYX Free Neon Staging Migrations** manually from the Actions tab and select that exact branch.

The workflow refuses to run on other branches, checks that the URL is a Neon TLS connection, validates the migration source inventory (99 files), runs the repository's official `npm run db:migrate:up`, and verifies the complete ordered `public.pgmigrations` ledger.

The workflow is manual-only. It does not deploy an application, alter `main`, touch production, or create paid resources.
