# RINOVYX — Financial Table Privilege Matrix

- Document ID: RINOVYX-FIN-DB-PRIV-MATRIX-001
- Revision: R0.1
- Status: DRAFT — READ-ONLY ACCESS DESIGN; NOT FOUNDER-APPROVED
- Exact source baseline: PR #143 head a822257c4fd3bc3f119e199c0e299d393fc8fa1c
- Review date: 2026-12-07
- Related: Database Role Separation Audit R0.1; Database Privilege and RLS Boundary Audit R0.1.

## 1. Purpose and interpretation

This matrix translates inspected SQL call sites into a proposed least-privilege grant model. It is not a record of grants currently installed in PostgreSQL. No database catalog was queried and no SQL was executed. Where the inspected API router does not show an operation, the matrix does not assume that a background worker or another module does not need it; those callers must be inventoried before grants are finalized.

Roles used below are proposed logical identities, not confirmed existing roles:
- runtime-api: request-serving application process.
- runtime-worker: separately isolated scheduled/background worker, only if such a worker is introduced and authorized.
- migrator: manually invoked schema migration identity.
- test-admin: disposable CI database/bootstrap identity.

## 2. Source evidence

- src/api/rinovyx-commission-router.ts, blob 0bfd72a91b70b07af1ce69bd00ca964c3322ed16: inspected SQL call sites include SELECT/INSERT for commission rates and assessments; SELECT/INSERT for settlement items; SELECT/INSERT/UPDATE for settlement statements and payment submissions; SELECT/INSERT for adjustment allocations; SELECT for commission adjustments; INSERT for financial ledger.
- migrations/030_rinovyx_daily_settlement_ledger.cjs, blob 44308f4e7ae5986e646d6c09b9233ad7be89fcb1: creates assessments, statements, items, payment submissions, suspensions, reminder log and ledger; enables and forces RLS; ledger mutation trigger rejects mutation.
- migrations/032_rinovyx_commission_disputes.cjs, blob 4e39ddd6a41edacff4e8c74af3e8ed1ddfb6e3e0: creates tenant-scoped dispute table.
- migrations/033_rinovyx_financial_adjustments.cjs, blob 4e92a329a3c89cc659ff18a772c585f4cc2c9265: creates adjustments and allocations; transition and allocation immutability triggers.
- migrations/034_rinovyx_store_commission_rate_rules.cjs, blob 5ce48e223e165190051f535678e74771b7bb121c: creates tenant-scoped rate history; no immutable-history trigger is defined in this migration.
- migrations/035_rinovyx_suspension_cutoff_reference.cjs, blob 38e3e3b8f15415d6637699a3e7ed4616b61ffb20; 036_rinovyx_disputed_statement_amounts.cjs, blob 47f63447f1bc4c2575371eb09bc371e4c28900b2; 037_rinovyx_payment_submitter_separation.cjs, blob d97bf14d74fc8a6d7b6d2e0976fedf46f293dddb: extend financial schema but do not establish a runtime role grant matrix.
- .github/workflows/ci.yml, blob d175c331ddced3b4707b98eaee04c49edfff5516: creates a restricted test role after migration; this role's test grants are not a staging runtime grant specification.

## 3. Proposed runtime API privilege matrix

Legend: R = SELECT; I = INSERT; U = UPDATE; D = DELETE; — = deny by default; * = do not grant without separately reviewed caller evidence.

| Table | runtime-api proposed | Rationale / restriction |
|---|---|---|
| rinovyx_store_commission_rate_rules | R, I | Router reads current rate and appends a new version. Deny U/D; add DB-level immutability protection and negative tests. |
| rinovyx_commission_assessments | R, I | Router creates assessments and reads them for settlement calculations. Deny U/D. |
| rinovyx_daily_settlement_statements | R, I, U | Router creates statements, reads/locks them and updates settlement/payment state in authorized transactions. Deny D. |
| rinovyx_daily_settlement_items | R, I | Router inserts settlement items; retain R only where settlement read paths require it. Deny U/D. |
| rinovyx_settlement_payment_submissions | R, I, U | Router submits payments and transitions pending submissions; deny D. Restrict U columns where practical to state/verification fields. |
| rinovyx_financial_ledger | R, I | Router inserts ledger entries; ledger is append-only. Deny U/D and retain immutable trigger as defense-in-depth. |
| rinovyx_commission_adjustments | R | Inspected router reads adjustment records for allocation calculations; no write call site was found in this router. Deny I/U/D until all writers are inventoried. |
| rinovyx_daily_settlement_adjustment_allocations | R, I | Router reads and inserts allocations; deny U/D, with immutable trigger retained. |
| rinovyx_commission_disputes | — | No direct access found in inspected commission router. Grant only after dispute route/caller inventory. |
| rinovyx_merchant_service_suspensions | — | No direct access found in inspected commission router; suspension workflow may use another module. Identify its caller before granting. |
| rinovyx_settlement_reminder_log | — | No direct access found in inspected commission router; reminder worker access is unverified. Prefer a separate worker role if required. |

Important: this is a least-privilege starting proposal for the inspected router, not a final deployable grant script. In particular, table privileges must be narrowed to column-level UPDATE where feasible, and all API, worker, maintenance, and reporting call sites must be inventoried before removing currently relied-upon privileges.

## 4. Role separation matrix

| Capability | runtime-api | runtime-worker (if required) | migrator | test-admin |
|---|---|---|---|---|
| Connect to application database | Yes, dedicated credential | Yes, separate credential | Only during approved migration window | Disposable CI only |
| SELECT tenant-scoped business data | Explicit per-table grants + RLS | Explicit per-task grants + RLS | DDL need only; no routine business reads | Fixture/test need only |
| INSERT/UPDATE business rows | Only listed route operations | Only documented job operations | Not for business operations | Test fixture setup only |
| DELETE financial history | No | No | No routine DML; DDL rollback separately controlled | Disposable fixtures only |
| CREATE/ALTER/DROP schema objects | No | No | Yes, limited target database | Disposable CI setup only |
| Own production financial tables | No | No | Ownership only if required and isolated; never inherited by runtime | No persistent ownership |
| SUPERUSER / BYPASSRLS / CREATEDB / CREATEROLE | No | No | No | Bootstrap may administer disposable CI outside app process |
| Membership in migrator/owner role | No | No | N/A | No runtime membership |

## 5. Mandatory database-level denials

Under the exact runtime role, PostgreSQL must reject:
- UPDATE and DELETE on rinovyx_store_commission_rate_rules.
- UPDATE and DELETE on rinovyx_financial_ledger.
- UPDATE and DELETE on rinovyx_daily_settlement_adjustment_allocations.
- DELETE on assessments, statements, settlement items, payment submissions, disputes, adjustments, suspensions and reminder history unless a separately approved retention/deletion policy explicitly requires it.
- CREATE/ALTER/DROP/TRUNCATE on all application schemas and objects.
- ALTER TABLE, DROP TRIGGER, CREATE OR REPLACE FUNCTION, policy changes, ownership changes and SET ROLE into privileged identities.
- Cross-tenant SELECT/INSERT/UPDATE even when the session attempts to manipulate app.tenant_id outside the authorized transaction boundary.

Do not rely on trigger-only immutability: pair it with denied UPDATE/DELETE privileges. Conversely, do not rely on ACLs alone for immutable financial records; keep database constraints/triggers and audit evidence.

## 6. Required grant and catalog verification

Before accepting this matrix:
1. Inventory every SQL call site across API routes, services, workers, CLI tools and scheduled jobs.
2. On disposable PostgreSQL, create the proposed roles without superuser/BYPASSRLS/CREATEDB/CREATEROLE attributes.
3. Apply migrations using a separate migrator identity, not postgres superuser.
4. Grant the proposed table/column/sequence/function privileges explicitly; revoke unnecessary PUBLIC and schema CREATE privileges.
5. Inspect ownership, direct and inherited role memberships, database/schema/table/sequence/function ACLs, default privileges and SECURITY DEFINER functions.
6. Run positive tests for every required API operation and negative tests for every denied operation under the exact runtime identity.
7. Run cross-tenant RLS tests and verify no owner, superuser, BYPASSRLS or SET ROLE escape path is available to runtime.
8. Capture has_table_privilege, has_schema_privilege and has_function_privilege results plus catalog snapshots as CI artifacts.
9. Verify that newly created objects receive no unintended runtime or PUBLIC grants through ALTER DEFAULT PRIVILEGES.
10. Confirm migration and runtime secrets are separate and migration credentials are absent from the application process environment.

## 7. Open questions / blockers

- Full caller inventory is incomplete for disputes, suspensions, reminder log, adjustments and background tasks.
- No dedicated staging runtime or migrator roles exist in evidence; staging has not been provisioned.
- No effective ACL/ownership/PUBLIC/default-privilege catalog snapshot has been collected.
- No PostgreSQL negative grant tests have been executed against the proposed runtime identity.
- Migration 034 still needs a durable database-level immutability guard or an equally strong verified privilege boundary; proposed runtime denial alone is not yet implemented.

## 8. Disposition

**Status: HOLD — PROPOSED TABLE PRIVILEGE MATRIX RECORDED; CALLER INVENTORY, ROLE PROVISIONING DESIGN, CATALOG SNAPSHOTS AND NEGATIVE TEST EVIDENCE REMAIN OPEN.**

This document is a design artifact only. It does not authorize code changes, grant/revoke execution, role creation, credential changes, database provisioning, live migration, deployment, merge, release, provider activation or financial operations.