# RINOVYX Neon staging migrations

This procedure targets only the dedicated Neon branch `rinovyx-v1-staging-20261225`, project `still-star-62000138`, database `rinovyx_test`. It is not production and must never contain production data.

## One-time repository configuration

Create a GitHub Actions repository secret named `RINOVYX_STAGING_DATABASE_URL`.

The currently configured GitHub Actions secret `RINOVYX_STAGING_DATABASE_URL` points to the staging login `rinovyx_app`. Inspection found that this login has elevated role attributes and is a member of `neon_superuser`; it is not acceptable as an application runtime identity and must be treated as a privileged migration identity only. A dedicated lower-privilege migration identity has not yet been provisioned. Do not create or substitute credentials until its exact Neon grants and role-membership behavior have been verified. Paste only a raw PostgreSQL URI into the secret when the approved identity is ready; never put the value in source code, issues, pull requests, or chat messages.

GitHub path: Settings → Secrets and variables → Actions → New repository secret.

The workflow currently validates the PostgreSQL scheme, exact Neon endpoint, database name, configured login name, TLS mode, and `CREATE` permission on `public` before applying migrations. Passing these checks does not make the configured login least-privileged. The migration remains blocked until the dedicated migration identity and workflow configuration are reconciled and validated. The workflow never prints the connection string and gives a sanitized error if the secret is not a valid URI.

## Run the Neon staging migration

Before this workflow is merged into the repository's default branch, GitHub does not expose its `workflow_dispatch` button. For the pre-merge staging run, the candidate branch has a guarded push trigger: update `.github/ops/run-neon-staging-migrations.trigger` and use a commit message containing `[run-neon-staging-migrations]`. The workflow still checks the exact candidate branch, the dedicated endpoint, database, role, TLS, and schema permission before applying anything. After it is available on the default branch, it can also be started from Actions → **RINOVYX Neon Staging Migrations** → **Run workflow**.

The workflow applies migrations using the repository's official `npm run db:migrate:up`, checks the complete ordered migration ledger, and verifies a second run is a no-op. It does not deploy the application, alter `main`, touch production, or create paid resources. If it fails, do not retry blindly; inspect the first failing migration and database state before deciding on a repair.

## PostgreSQL 17 rehearsal

The separate **RINOVYX PostgreSQL 17 Migration Rehearsal** workflow uses a disposable PostgreSQL service inside GitHub Actions. It validates the migration chain independently, but it is not evidence that migrations have been applied to Neon.

## Current known staging state

The Neon staging branch exists, but the application schema and migration ledger have not yet been installed there. The workflow derives the expected ordered migration ledger from the exact checked-out branch at runtime; it does not rely on a hard-coded migration count. The disposable PostgreSQL rehearsal and the Neon staging run remain separate validations. A successful PostgreSQL rehearsal does not replace the Neon staging run.


## Security gate update — 2026-12-25

- The actual staging branch is `rinovyx-v1-staging-20261225`; the previous branch label in this document was stale.
- The workflow currently validates `rinovyx_app`, while this document previously named `rinovyx_migrator`. The latter does not currently exist in Neon. This mismatch is now documented as a blocker, not treated as a completed setup.
- Read-only inspection found the current `rinovyx_app` login has elevated role attributes and membership in `neon_superuser`. Do not reuse it as the application runtime role.
- The Neon staging migration is not authorized to run until a dedicated migration login, exact grants, secret URI, and workflow checks are aligned and independently verified. The Neon schema remains untouched.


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
