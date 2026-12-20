# RINOVYX — Neon Environment Inventory

**Verified:** 2026-12-21  
**Purpose:** Record the actual Neon project/branch topology so application database, object storage, and runtime secrets are not confused with an application hosting service.

## 1. Active Neon projects found

### `rinovyx-test`

- Project ID: `still-star-62000138`
- Region: `aws-eu-central-1`
- PostgreSQL: 17
- Default branch: `main` (`br-royal-math-bg3qxfxf`)
- Staging branch: `rinovyx-staging-free-20261216` (`br-morning-tree-bgukr5ys`)
- Migration validation branch: `rinovyx-migration-validation` (`br-billowing-base-bgoviqie`)
- Additional validation branch: `rinovyx-migration-validation-20261212` (`br-red-band-bglxfsoe`)
- Staging compute state: ready at inspection.

**Staging branch findings:**

- The only non-system schema tables returned by the Neon table inventory are the nine `neon_auth` tables.
- No application tables or `pgmigrations` ledger were present at inspection.
- Neon Auth is enabled on database `rinovyx_test`; email/password sign-up is enabled and email verification is not required. This is a staging configuration and must be reviewed before any external exposure.
- Neon Object Storage is enabled in `eu-central-1`.
- Private bucket `rinovyx-private-assets` exists.
- No Neon Functions were deployed on this branch at inspection.
- The scoped storage credentials returned by Neon were associated with other branches; no staging-branch scoped credential was listed.

**Migration validation branch findings:**

- `rinovyx-migration-validation` exists and was ready at inspection.
- It contained no application tables or migration ledger at inspection.
- It is not the same branch as `rinovyx-migration-validation-20261212`.

### `rinovyx-keycloak-preview`

- Project ID: `withered-resonance-86693805`
- Region: `aws-eu-central-1`
- PostgreSQL: 17
- Default branch: `main` (`br-morning-cake-bgtg6be6`)
- No application tables or Neon Auth tables were returned at inspection.
- Neon Object Storage is enabled, but no bucket exists on this branch.
- No Neon Functions were deployed at inspection.

## 2. Runtime and secret-management boundary

The repository is an Express/Node.js application (`npm start` runs `dist/server.js`) and uses environment-based configuration such as `DATABASE_URL` and `RINOVYX_SELLER_BANK_DETAILS_ENCRYPTION_KEY`.

Neon currently provides the observed PostgreSQL and Object Storage resources. No Neon Function exists to receive the application's runtime secrets. A Neon database project is not, by itself, proof that the Express application is deployed or running.

Do not store application encryption keys, bank details, database URLs, or passwords in SQL tables, migrations, source files, GitHub issues, or public documentation. The seller-bank encryption key must be supplied only to the actual trusted application runtime. Neon Function environment variables are an option only if the application is deliberately adapted and deployed as a Neon Function; do not assume that a Function runtime exists.

## 3. Migration workflow status

- No application migration was applied to any inspected Neon branch during this inventory.
- The default-branch workflow `.github/workflows/rinovyx-neon-migration-validation.yml` references a fixed historical checkout, an old endpoint guard, and an expected ledger count of 36. It is not a valid execution path for the current migration sequence without a reviewed update.
- The integration branch's current migration sequence must first pass the repository's migration syntax, historical-upgrade, PostgreSQL RLS, and exact-head CI checks.
- Use a disposable validation branch for migration rehearsal. Do not apply to `main` or activate live payment flows as part of this work.

## 4. Next engineering gates

1. Confirm the intended application runtime/hosting target separately from the Neon database.
2. Reconcile the current migration chain with a disposable Neon validation branch and verify the complete migration ledger.
3. Review staging Neon Auth sign-up and email-verification policy before external exposure.
4. Provision and verify private-storage access for the actual runtime using scoped credentials stored only in its secret manager.
5. Supply the seller-bank encryption key only after the actual runtime target is identified.
6. Verify real application flows (database transaction, private upload/download, authenticated seller settings and buyer order access) before calling the environment operational.

**Safety:** This inventory is read-only. It does not create credentials, change Neon configuration, apply migrations, deploy an application, or enable financial transactions.


## 3A. Current integration-branch migration verification (2026-12-21)

The integration branch `integration/rinovyx-v1-staged-assembly-20261220` contains **126 migration source files**, with numeric prefixes spanning `001` through `130`. The highest prefix is not the file count; the current source inventory was counted directly from the branch tree.

- `npm run db:migrate:check` validates filename format, unique prefixes, strictly increasing prefixes, and JavaScript syntax. It does not connect to Neon or apply SQL.
- `.github/workflows/ci.yml` contains a PostgreSQL historical-upgrade job. Its baseline is 36 historical migrations and its current expected ledger count is 126, matching the current branch's 126 source files. This job uses an ephemeral GitHub Actions PostgreSQL service; it is not a Neon deployment.
- `.github/workflows/rinovyx-neon-migration-validation.yml` on the default branch is still tied to a pinned historical checkout, a fixed historical Neon endpoint, and a 36-record ledger expectation. It must not be used for the current integration branch.
- `.github/workflows/rinovyx-free-neon-staging-migrations.yml` on the integration branch is also stale: it is gated to the older branch `integration/rinovyx-v1-staging-complete-20261214` and asserts 95 migrations. It is not a valid workflow for this integration branch.
- The current integration branch does not contain a current, branch-scoped Neon migration workflow. The repository CI is the correct next gate before any disposable-Neon rehearsal.

**Correction to interpretation:** migration `130` is the highest numbered migration, not the total number of migration files. The verified source count is 126; the existing CI expectation of 126 is correct and should not be changed merely because the highest prefix is 130.

No Neon branch was modified and no application migration was applied during this verification.
