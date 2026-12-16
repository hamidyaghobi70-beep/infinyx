# RINOVYX free Neon staging database

This procedure uses the dedicated Neon branch `rinovyx-staging-free-20261216` in the existing free Neon project. It is not production and must never be used for production data.

## One-time repository configuration

Configure two separate GitHub Actions repository secrets:

- `RINOVYX_STAGING_MIGRATOR_DATABASE_URL`: connection URL for the dedicated staging branch `rinovyx-staging-free-20261216`, database `rinovyx_test`, authenticated specifically as `rinovyx_migrator`.
- `RINOVYX_STAGING_RUNTIME_DATABASE_URL`: connection URL for the same branch and database, authenticated specifically as `rinovyx_app_limited`.

Both URLs must enforce TLS (`sslmode=require` or `sslmode=verify-full`) and point to Neon. Never reuse the migrator credential as the application runtime credential. Do not use the Neon main branch URL or any production URL. Do not put credentials in source code, issues, pull requests, or chat messages.

GitHub path: Settings → Secrets and variables → Actions → New repository secret.

## Run

After this workflow is merged into `integration/rinovyx-v1-staging-complete-20261214`, it can be run manually from the Actions tab by selecting that exact branch. Running it applies database migrations and provisions/verifies the application grant-role membership; this is a database-changing operation and requires explicit approval before dispatch.

The workflow refuses to run on other branches, validates the migration source inventory (95 files), runs the repository's official `npm run db:migrate:up`, verifies the complete ordered `public.pgmigrations` ledger, and checks that the separate runtime connection uses the limited role, inherits the application grant role, can read commission assessments and append ledger entries, and cannot update assessment history or delete ledger history.

The workflow is manual-only. It does not deploy an application, alter `main`, touch production, or create paid resources.
