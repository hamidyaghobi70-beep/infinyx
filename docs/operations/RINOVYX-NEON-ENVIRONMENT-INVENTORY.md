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


## 4. Current finance integration candidate verification (2026-12-25)

The current candidate is branch `integration/rinovyx-v1-staged-finance-20261222`, exact head `ad1eb10192c0f056d745a790969c437daac639f7` at the time of this inspection. The older 126-file / 130-prefix inventory above describes the earlier staged-assembly branch and is not the current candidate inventory.

### Current migration source inventory

- The current candidate contains **183 migration files** with numeric prefixes spanning `001` through `187`.
- Prefixes `017`, `018`, `019`, and `090` are absent. The repository checker requires valid filenames, unique prefixes, strictly increasing order, and valid JavaScript syntax; it does not require contiguous numbering.
- The current candidate's PostgreSQL 17 Migration Rehearsal passed on the exact head. It validated migration sources, provisioned the least-privilege application role, applied the complete chain, compared the ordered `public.pgmigrations` ledger with the source inventory, and verified that a second migration run was a no-op.
- Exact-head PR CI passed all nine jobs after the initially cancelled macOS Node 24 job was rerun. The PR Browser E2E, Core Engine v1, authenticated-principal security tests, and PostgreSQL 17 Migration Rehearsal also passed. These are repository CI results, not proof of a Neon migration.

### Current read-only Neon state

Project: `still-star-62000138` (`rinovyx-test`), PostgreSQL 17.

- Default `main` branch: `br-royal-math-bg3qxfxf`, currently reported `ready`. Database `rinovyx_test` has an empty `public` schema; no application tables or `pgmigrations` ledger were found.
- Dedicated staging branch: `rinovyx-staging-free-20261216` (`br-morning-tree-bgukr5ys`), currently reported `ready`. Its `neon_auth` schema contains nine Auth tables; its `public` schema has no application tables or migration ledger.
- `rinovyx-migration-validation-20261212` remains present and ready. The older `rinovyx-migration-validation` and `rinovyx-migration-audit-20261210` branches are archived.
- These branch and schema details were obtained through read-only inspection. No application migration was applied to Neon, and no Neon schema, branch, credential, or compute setting was changed.

### Workflow distinction and staging gate

- `.github/workflows/rinovyx-free-neon-staging-migrations.yml` is the disposable **PostgreSQL 17 Migration Rehearsal**. It does not connect to Neon.
- `.github/workflows/rinovyx-neon-staging-migrations.yml` is the separate guarded workflow for the dedicated Neon staging branch. It validates the exact Neon endpoint, database, TLS, schema-create permission and the privileged `rinovyx_app` migration-only login. It does not use `rinovyx_app` as the application runtime identity.
- The Neon staging workflow has not been run for this candidate. A successful PostgreSQL 17 rehearsal does not replace that staging run. Do not trigger it until the staging secret and role are independently confirmed and the operator explicitly authorizes applying the candidate migration chain to that persistent staging database.

### Financial and delivery policy reconciliation

The current candidate includes forward-only migrations that supersede older behavior; do not infer current policy from historical migrations in isolation:

- Migration 148 enforces the universal 700-basis-point (7%) rate for existing and newly added categories through a default and insert guard.
- Migration 156 recognizes the platform's 7% commission after an authorized manual `deposit_verified` event. Delivery and buyer-response workflows do not gate revenue recognition; the buyer's payment declaration alone is not proof of receipt.
- Migration 157 publishes the current V1 immediate-revenue policy version.
- Migration 159 retires platform-imposed seller delivery deadlines. Delivery terms remain an agreement between buyer and seller.

This section supersedes only the older candidate's inventory and workflow-status statements above; it does not authorize a production migration, merge, release, or deployment.


### Current RINOVYX V1 staging branch and role separation — read-only audit 2026-12-25

The current candidate staging branch is `rinovyx-v1-staging-20261225` (`br-winter-queen-bglz74wu`) in project `still-star-62000138`, database `rinovyx_test`. This is distinct from the older branches listed above.

- Read-only audit result: `public.pgmigrations` has 0 rows; no application migration has been applied to this branch.
- The only one of the expected RINOVYX roles present in the read-only role query is `rinovyx_app`. It is a LOGIN role with `CREATEROLE`, `CREATEDB` and `BYPASSRLS`, and is a member of Neon-managed `neon_superuser`.
- In the current Neon migration workflow, `RINOVYX_STAGING_DATABASE_URL` is a migration-only credential for `rinovyx_app`. It is not an application runtime connection string and must never be placed in the Render runtime `DATABASE_URL`.
- The disposable PostgreSQL 17 rehearsal creates `infinyx_app` as a NOLOGIN, non-privileged group role and uses a separate `rinovyx_migrator` login for migration execution. Those ephemeral roles are not present on the Neon staging branch.
- A guarded pre-migration step has now been added to `rinovyx-neon-staging-migrations.yml`: when the repository variable `RINOVYX_ENABLE_NEON_STAGING_MIGRATIONS` is exactly `true` and the operator types `RUN-RINOVYX-NEON-STAGING-MIGRATIONS` (or uses the separately guarded trigger-file path), it creates `infinyx_app` only if absent, verifies its NOLOGIN/non-privileged attributes, and refuses to adopt or alter an existing role with unexpected privileges. This code change has not run against Neon.
- A separate least-privilege runtime LOGIN role (proposed name: `rinovyx_runtime`) with membership in `infinyx_app` has not been provisioned. The Render runtime must use that separate login identity, never the privileged `rinovyx_app` migration credential.
- No Neon role, credential, branch, schema, compute or data was changed by this audit. The guarded Neon migration workflow has not been run.

This section supersedes the older workflow-role statement above. The successful disposable PostgreSQL 17 rehearsal is not a Neon staging migration and does not authorize running the guarded Neon workflow.


## Verified staging-state correction — 2026-12-26 (read-only)

This section supersedes the older statements above that said the staging branch had no application schema or migration ledger. Those statements were accurate for an earlier inspection but are no longer current.

Target verified:
- Neon project: `still-star-62000138` (`rinovyx-test`), PostgreSQL 17.
- Branch: `rinovyx-v1-staging-20261225` (`br-winter-queen-bglz74wu`).
- Active application database: lowercase `rinovyx_test`.
- The case-distinct database `Rinovyx_test` currently has no non-system tables; do not point the application at it.
- Lowercase `rinovyx_test` contains 147 public application tables.
- `public.pgmigrations` contains 195 applied rows; the latest applied migration is `199_rinovyx_bind_seller_referral_to_authenticated_context`.
- Candidate migrations 200–204 are not applied on this staging branch.

### Runtime-role verification

Read-only role inspection confirms:
- `rinovyx_app` is a LOGIN role with `CREATEDB`, `CREATEROLE`, `REPLICATION`, and `BYPASSRLS`, and inherits the Neon-managed `neon_superuser` role. It is a privileged migration identity only; it must never be used as the authenticated application runtime.
- `infinyx_app` is a NOLOGIN, non-superuser privilege group with no elevated role attributes.
- `rinovyx_runtime` is a restricted LOGIN role, inherits `infinyx_app`, and has no `BYPASSRLS`, `CREATEDB`, `CREATEROLE`, or `REPLICATION` attributes.
- On the currently inspected database, `rinovyx_runtime` does not yet have SELECT/INSERT/UPDATE/DELETE privileges on `public.web_sessions`. Migration 201 is therefore still required before the authenticated runtime can pass its intended OIDC/session privilege checks.

### Release and migration gate

The current integration candidate carries migrations 200–204 (with 201 supplied by the preceding runtime-ACL stage). The intended ordered upgrade is 200 → 201 → 202 → 203 → 204. Repository PostgreSQL rehearsal is separate from applying these migrations to the persistent Neon staging branch.

Do not run the Neon migration workflow yet. Its configured `RINOVYX_STAGING_DATABASE_URL` uses the privileged `rinovyx_app` identity. A dedicated, least-privilege migration login has not yet been provisioned and independently verified. Keep this as a staging blocker until the migration identity, grants, secret configuration, and workflow preflight are reconciled.

No database objects, role grants, credentials, branches, production resources, or payment flows were changed during this audit. All checks above were read-only.


## Render hosting audit — 2026-12-26 (read-only)

The connected Render workspace currently contains five RINOVYX resources, and all five are `static_site` services:

| Service | Branch | Current deployed commit date | Auto deploy |
|---|---|---:|---|
| `rinovyx-design-studio-preview` | `feat/rinovyx-visual-design-studio-20261226` | 2026-12-26 | Off |
| `rinovyx-command-center-preview` | `feat/rinovyx-command-center-20261226` | 2026-12-26 | Off |
| `rinovyx-electric-preview` | `feat/rinovyx-central-room-hub-20261226` | 2026-12-26 | Off |
| `rinovyx-v1-new-preview` | `fix/rinovyx-fee-wording-v11-20261226` | 2026-12-26 | Off |
| `rinovyx-preview` | `integration/rinovyx-v1-staged-finance-20261222` | 2026-12-23 | Off |

Read-only environment-variable inspection returned no service-level environment keys on any of these static sites. Their build configuration publishes the `public` directory after `npm ci && npm run build`.

No Render `web_service`, `private_service`, `background_worker`, or `cron_job` was found in the connected workspace. Therefore the inspected Render environment currently provides static UI previews only; it does not provide a deployed Express/API runtime, authenticated database connection, private-storage runtime, or background-worker execution. This does not rule out an application runtime on another hosting provider, but none was identified by this Render inventory.

The `rinovyx-preview` static site is not current with the UI work under review: it remains on the older integration branch and its latest live deploy is dated 2026-12-23. The current UI PR branch is not deployed to that service. Do not treat the current preview URL as evidence that the latest marketplace or seller-panel code is live.

### Deployment gate

Before a functional end-to-end staging environment can be called operational, select and verify a hosting target for the Express application and any required background workers, then configure the least-privilege runtime database identity, TLS, OIDC, encryption keys, and private-storage credentials in that host's secret manager. Do not place the privileged `rinovyx_app` migration identity in the runtime's `DATABASE_URL`. Keep the static preview deployment separate from the authenticated backend deployment.

This was a read-only inventory. No Render service, branch, environment variable, deploy, paid plan, or Neon resource was changed.


### Additional read-only RLS inventory — 2026-12-26

A catalog-level read-only scan of the active lowercase staging database (`rinovyx_test`) found:
- 147 ordinary public tables.
- 120 tables have both RLS enabled and FORCE ROW LEVEL SECURITY.
- 27 tables do not have RLS enabled.
- 11 tables have RLS enabled but no policy; under PostgreSQL RLS semantics these tables are default-deny for roles subject to RLS, rather than automatically public.

The 27 tables without RLS were inspected for privileges of `rinovyx_runtime` and `infinyx_app`. Both roles have no SELECT/INSERT/UPDATE/DELETE access on the sensitive identity, session, platform-wallet journal, rate-limit, and audit tables in that set. Four policy/reference tables have SELECT-only grants: `rinovyx_commission_category_rates`, `rinovyx_commission_policy_versions`, `rinovyx_deposit_contract_versions`, and `rinovyx_seller_delivery_policy_state`. No write grants were observed for these roles on the 27 RLS-disabled tables.

The 11 RLS-enabled/no-policy tables are platform-staff permission/role tables and internal deposit-review/refund-evidence/cleanup tables. They remain default-deny for the inspected runtime role; verify intended access paths through reviewed SECURITY DEFINER functions or explicitly scoped policies before changing anything.

This scan does not establish that all application routes are correctly authorized. It is a database catalog and effective-privilege snapshot only. Keep the dedicated runtime identity and migration workflow blockers above in place until the OIDC/session grant migration and a least-privilege migration login are independently validated.


### Render Blueprint reconciliation — 2026-12-26

The repository also contains a `render.yaml` Blueprint declaration for a free web service named `rinovyx-free-staging`:

- Compute plan: `free`; region: Frankfurt; automatic deploy: off.
- It runs the Node/Express server with `npm start`, publishes the `/health` check, and is configured for PostgreSQL Audit storage.
- The in-process delivery worker is disabled; real-money collection is explicitly false.
- The Blueprint has no persistent disk and expects the Audit ledger in Neon.
- It declares root and wildcard custom domains. Render documents custom domains on Free web services and two included domains on its $0 Hobby workspace plan.

The Blueprint currently points to the older branch `integration/rinovyx-v1-staged-finance-20261222`, not the current integration candidate `fix/rinovyx-v1-integration-candidate-20261226`; its branch target must be reviewed before any apply.

The authenticated Express composition calls `createApiApp`, which serves the approved `public` HTML/assets and API routes on the same origin. Therefore the intended Free staging web service can host the frontend and authenticated API together; the existing static-site previews are not that full-stack runtime.

This is source configuration only. The connected Render workspace does not currently contain the declared `rinovyx-free-staging` web service; no Blueprint deployment has been approved or applied. The five existing Render resources remain static sites.

A Free Render web service is suitable only as a staging/preview target: it spins down after 15 minutes without inbound traffic and can take about one minute to wake; its local filesystem is ephemeral and it cannot attach a persistent disk. Free web services also have monthly instance-hour limits. Do not present this as production-grade availability.

The Blueprint cannot be safely activated yet:
1. `DATABASE_URL` must use the restricted `rinovyx_runtime` login, never the privileged migration-only `rinovyx_app` login.
2. The current Neon staging ledger is only through migration 199; the runtime grants from migration 201 and candidate migrations 200–204 remain pending.
3. The `sync: false` TLS, OIDC, API-audience, and MFA variables require verified secret values before the service can start.
4. The private object-storage confirmation flag is deliberately false, and real-money collection is deliberately disabled.

Do not approve or apply this Blueprint until the database migration identity, runtime grants, required secrets, and free-tier behavior have been verified. No Render Blueprint, service, custom domain, or deployment was changed during this audit.


### Neon Object Storage reconciliation — 2026-12-26

Read-only Neon inspection of staging branch `br-winter-queen-bglz74wu` confirmed:

- Object Storage is enabled in the Frankfurt region (`eu-central-1`).
- The bucket `rinovyx-private-assets` exists with provider-reported access level `private`.
- The bucket currently contains zero objects.
- The Render Blueprint already declares the matching endpoint, bucket name, and region.
- The Blueprint does not contain an Object Storage access key or secret, and `RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED` remains `false`.
- No Object Storage credentials were issued, no object was uploaded, and the application remains fail-closed.

Neon documents 5 GB of Object Storage per project on the Free plan. This is sufficient for the initial image quota model, subject to the project's network-transfer allowance. The application code currently enforces 10 MiB per product image and 100 MiB aggregate per store.

Do not change the confirmation flag or create credentials until the private-bucket policy has been independently confirmed and the least-privilege storage credential can be placed directly into the eventual runtime secret manager. The bucket's `private` access-level observation is recorded, but is not treated as an operator attestation or proof of a tested live upload path.
