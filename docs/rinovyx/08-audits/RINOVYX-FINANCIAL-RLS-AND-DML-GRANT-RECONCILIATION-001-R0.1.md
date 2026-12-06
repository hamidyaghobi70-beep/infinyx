# RINOVYX — Financial RLS and DML Grant Reconciliation

- Document ID: RINOVYX-FIN-RLS-DML-RECON-001
- Revision: R0.1
- Status: DRAFT — READ-ONLY DESIGN; NOT FOUNDER-APPROVED
- Source baseline: PR #143 head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`
- Review date: 2026-12-07

## 1. Purpose and limits

This document reconciles the API caller inventory with migrations 030–037, tenant RLS policies and observed SQL DML. It proposes least-privilege requirements; it does not report actual PostgreSQL grants. No database was queried, no role was created, and no code or migration was changed.

## 2. Tenant RLS evidence

- Migration 030 enables and FORCEs RLS on assessments, statements, settlement items, payment submissions, merchant suspensions, reminder log and financial ledger. Each receives a tenant policy with both USING and WITH CHECK bound to `tenant_id = current_setting('app.tenant_id', true)`.
- Migration 032 applies ENABLE + FORCE RLS and USING/WITH CHECK tenant policy to `rinovyx_commission_disputes`.
- Migration 033 applies ENABLE + FORCE RLS and USING/WITH CHECK tenant policies to `rinovyx_commission_adjustments` and `rinovyx_daily_settlement_adjustment_allocations`.
- Migration 034 applies ENABLE + FORCE RLS and USING/WITH CHECK tenant policy to `rinovyx_store_commission_rate_rules`.
- `withTenantTransaction` starts a transaction, executes `set_config('app.tenant_id', $1, true)` (transaction-local), verifies active tenant membership, then runs the authorized callback. This is the application mechanism that supplies the RLS tenant context.
- `createRinovyxAuthenticatedApiRouter(pool)` mounts commission, suspension, dispute and adjustment routers using the same supplied Pool. Pool configuration reads `DATABASE_URL`; no separate Runtime/Migrator URL is visible in the inspected configuration.
- FORCE RLS does not constrain superusers or roles with BYPASSRLS. No catalog snapshot of the actual deployed role, ownership, memberships or effective privileges is available. Therefore RLS configuration in migrations is confirmed, but effective runtime enforcement is not yet proven.

## 3. Observed DML and proposed API-role minimum

| Table | API operations observed | Proposed API-role minimum | Database guard / caveat |
|---|---|---|---|
| `rinovyx_store_commission_rate_rules` | SELECT, INSERT | SELECT, INSERT | No immutable-history trigger in migration 034. Deny UPDATE/DELETE; add DB enforcement or prove runtime role cannot mutate history. |
| `rinovyx_commission_assessments` | SELECT, INSERT, UPDATE | SELECT, INSERT, UPDATE | UPDATE is required for dispute submit/review and adjustment posting; narrow columns if feasible. |
| `rinovyx_daily_settlement_statements` | SELECT, INSERT, UPDATE | SELECT, INSERT, UPDATE | UPDATE required for close, dispute holds and adjustment posting. Deny DELETE. |
| `rinovyx_daily_settlement_items` | SELECT, INSERT | SELECT, INSERT | SELECT is required by dispute intake; INSERT by settlement close. Deny UPDATE/DELETE. |
| `rinovyx_settlement_payment_submissions` | SELECT, INSERT, UPDATE | SELECT, INSERT, UPDATE | Deny DELETE; narrow UPDATE to lifecycle/verification fields where feasible. |
| `rinovyx_merchant_service_suspensions` | SELECT, INSERT, UPDATE | SELECT, INSERT, UPDATE | Suspension lifecycle writes plus customer/marketing gate reads. Deny DELETE. |
| `rinovyx_settlement_reminder_log` | No in-repository caller found | No API-role grant pending a verified caller | Migration creates RLS table, but no in-repo worker/job caller exists in inspected tree. External scheduler remains unknown. |
| `rinovyx_financial_ledger` | INSERT | INSERT | Migration 030 trigger rejects UPDATE/DELETE. No API SELECT caller found; keep API SELECT denied unless separately justified. |
| `rinovyx_commission_disputes` | SELECT, INSERT, UPDATE | SELECT, INSERT, UPDATE | Deny DELETE. Dispute submission/review and adjustment posting update lifecycle. |
| `rinovyx_commission_adjustments` | SELECT, INSERT, UPDATE | SELECT, INSERT, UPDATE | Migration 033 transition trigger constrains UPDATE/DELETE; verify exact trigger behavior with negative tests. |
| `rinovyx_daily_settlement_adjustment_allocations` | SELECT, INSERT | SELECT, INSERT | Migration 033 immutable trigger rejects UPDATE/DELETE. |

These are route-derived minimum operations, not executable GRANT statements. They assume one HTTP API role serves the inspected routers. If separate read/reporting or worker processes are introduced, grant them distinct roles rather than broadening the API role.

## 4. Cross-cutting privileges not settled by this matrix

- `PostgresSecurityAuditSink` writes security audit events inside tenant transactions. Its target table, function dependencies and required INSERT/SELECT permissions must be inventoried separately; this document does not imply that financial-table grants cover audit persistence.
- Tenant membership authorization reads `tenant_memberships`. Required access to platform tables is outside the financial-table scope.
- The routes call PostgreSQL advisory-lock functions. The effective role's ability to execute any custom SECURITY DEFINER functions, and function search_path safety, require catalog review.
- The app pool uses `DATABASE_URL`; no distinct migration credential was found in inspected application pool configuration. The staging runbook's separate migration/runtime identity design must be reconciled with implementation before staging.

## 5. Required catalog proof before final GRANT plan

Capture from the exact intended Runtime login and a database administrator session:

- `pg_roles`: `rolsuper`, `rolbypassrls`, `rolcreaterole`, `rolcreatedb`, `rolinherit`, `rolcanlogin`.
- `pg_auth_members`: direct and inherited role memberships; prove Runtime cannot `SET ROLE` to owner/migrator or inherit elevated privileges.
- `pg_class` / `pg_namespace`: table owner, relrowsecurity, relforcerowsecurity and relation kind for all scoped tables.
- `pg_policies`: exact policy expressions and roles for every scoped table.
- `information_schema.table_privileges`, `column_privileges`, `role_table_grants`, `aclexplode`, and `has_table_privilege` / `has_column_privilege`: effective grants including PUBLIC, inherited grants and ownership.
- `pg_proc` and `pg_default_acl`: SECURITY DEFINER routines, function EXECUTE grants, safe `search_path`, and default privileges.
- Prove Runtime is not table owner, superuser, BYPASSRLS, schema owner, or member of Migrator/Test-Admin roles; prove it has no schema DDL, policy/trigger mutation, ownership transfer, or role escalation.

## 6. Required tests

1. Run positive route integration tests under the exact proposed Runtime role for every DML operation in section 3.
2. Run negative UPDATE/DELETE tests for rates, ledger, settlement items, adjustment allocations and all financial-history tables where no mutation route exists.
3. Test cross-tenant SELECT/INSERT/UPDATE denial for every RLS table, including missing tenant context and a mismatched tenant row.
4. Test that the Runtime role cannot disable/alter RLS, create/replace triggers or policies, change ownership, create roles, or assume Migrator/Test-Admin.
5. Test SECURITY DEFINER functions and PUBLIC/default privileges explicitly.
6. Run the same tests with the actual connection role configured for the application, not a test-only role with different grants.
7. Resolve the reminder-log ownership question. If an external scheduler exists, specify its independent role and only its required operations; otherwise keep it ungranted to API.

## 7. Decision gates

- The route-derived operation matrix is sufficiently complete for the API routers in the inspected PR #143 tree.
- The actual Runtime privilege state is unknown. No GRANT/REVOKE script can be approved until catalog evidence and tests exist.
- A single broad shared API role is a provisional deployment assumption, not a final security decision. Separate Runtime API, optional worker, Migrator and Test-Admin identities are preferred.
- Do not run destructive rollback or database migrations as part of this review. Staging remains forward-only.

**Disposition: HOLD — RLS POLICY DEFINITIONS VERIFIED IN SOURCE; EFFECTIVE ROLE ENFORCEMENT AND CATALOG EVIDENCE NOT VERIFIED.**

No database access, grants/revokes, role provisioning, credential changes, migrations, staging deployment, merge, release, provider activation or financial operation is authorized.