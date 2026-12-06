# RINOVYX — Financial Data Caller Inventory

- Document ID: RINOVYX-FIN-CALLER-INVENTORY-001
- Revision: R0.1
- Status: DRAFT — READ-ONLY SOURCE INVENTORY; NOT FOUNDER-APPROVED
- Source baseline: PR #143 head a822257c4fd3bc3f119e199c0e299d393fc8fa1c
- Review date: 2026-12-07

## 1. Scope

This inventory traces SQL access visible in the PR #143 commission API router and selected migration definitions. It is not a repository-wide proof that no other caller exists. GitHub code search did not return indexed results for the searched financial table identifiers; therefore, absence outside the inspected router is recorded as unknown, not as proof of no caller. No code, database, ACL or role was changed.

## 2. Primary caller: createRinovyxCommissionRouter

Source: src/api/rinovyx-commission-router.ts, blob 0bfd72a91b70b07af1ce69bd00ca964c3322ed16.

| Route / operation | Financial tables accessed | SQL operations observed |
|---|---|---|
| POST /commission/rates | rinovyx_store_commission_rate_rules | SELECT MAX(version); INSERT new version. |
| GET /commission/statements | rinovyx_daily_settlement_statements; rinovyx_settlement_payment_submissions | SELECT statements and correlated SUM of verified submissions. |
| POST /commission/orders/:orderId/assess | rinovyx_commission_assessments; rinovyx_store_commission_rate_rules; rinovyx_daily_settlement_statements; rinovyx_financial_ledger | SELECT/INSERT assessment; SELECT current rate and settlement state; INSERT ledger entry. Also locks and reads orders. |
| POST /commission/settlements/close | rinovyx_commission_assessments; rinovyx_daily_settlement_statements; rinovyx_daily_settlement_items; rinovyx_commission_adjustments; rinovyx_daily_settlement_adjustment_allocations | SELECT payable assessments and adjustments/allocations; INSERT statement, items and allocations; UPDATE statement totals/state. |
| POST /commission/payment-submissions | rinovyx_settlement_payment_submissions; rinovyx_daily_settlement_statements | SELECT prior/idempotency and statement state; INSERT submission. |
| POST /commission/payment-submissions/:id/verify | rinovyx_settlement_payment_submissions; rinovyx_daily_settlement_statements; rinovyx_financial_ledger | SELECT submission/statement; UPDATE submission and statement; INSERT ledger. |
| POST /commission/payment-submissions/:id/reject | rinovyx_settlement_payment_submissions | SELECT FOR UPDATE; UPDATE state/rejection reason. |

All listed operations are executed through runAuthorizedTenantOperation and tenant transaction context in the inspected router. This is application authorization evidence, not proof of the database role's effective grants.

## 3. Table-by-table observed caller coverage

| Table | Observed API caller | Observed operations | Confidence / unresolved callers |
|---|---|---|---|
| rinovyx_store_commission_rate_rules | Rates, assessment | SELECT, INSERT | Direct router call sites confirmed. No UPDATE/DELETE call observed. |
| rinovyx_commission_assessments | Assess, settlement close | SELECT, INSERT | Direct router call sites confirmed. No UPDATE/DELETE call observed. |
| rinovyx_daily_settlement_statements | Statements read, assess, close, payment submit, verify | SELECT, INSERT, UPDATE | Direct router call sites confirmed. No DELETE call observed. |
| rinovyx_daily_settlement_items | Settlement close | INSERT | SELECT may be needed by uninspected read/reporting paths; not confirmed in this router excerpt. No UPDATE/DELETE observed. |
| rinovyx_settlement_payment_submissions | Statements read, payment submit, verify, reject | SELECT, INSERT, UPDATE | Direct router call sites confirmed. No DELETE observed. |
| rinovyx_financial_ledger | Assess, verify | INSERT | Append-only behavior intended; no SELECT in inspected router. Other reporting/reconciliation readers remain unknown. |
| rinovyx_commission_adjustments | Settlement close | SELECT | No write call observed in this router. Writer/adjustment workflow may be elsewhere; unresolved. |
| rinovyx_daily_settlement_adjustment_allocations | Settlement close | SELECT, INSERT | No UPDATE/DELETE observed. |
| rinovyx_commission_disputes | None identified in inspected commission router | Unknown | Dispute API/service/worker callers not yet inventoried. Do not revoke existing access based on this partial inventory. |
| rinovyx_merchant_service_suspensions | None identified in inspected commission router | Unknown | Suspension lifecycle callers not yet inventoried. |
| rinovyx_settlement_reminder_log | None identified in inspected commission router | Unknown | Reminder scheduler/worker callers not yet inventoried. |

## 4. Non-financial dependencies visible in the router

- orders: SELECT ... FOR UPDATE during commission assessment. The actual runtime role needs the corresponding tenant-scoped order access already required by this route; this matrix does not attempt to re-specify all platform tables.
- Security audit sink: privileged-action events are written through PostgresSecurityAuditSink and recordSecurityAuditEvent within the tenant transaction. Its target table and exact grants must be included in the full role inventory before a grant set is finalized.
- Tenant membership and authorization queries are mediated by runAuthorizedTenantOperation and tenant transaction infrastructure. Their database dependencies are outside the financial-table matrix.

## 5. Corrections to the proposed privilege matrix

1. For rinovyx_daily_settlement_items, SELECT is not demonstrated by the inspected commission router; keep it ungranted unless another caller requires it.
2. For rinovyx_financial_ledger, SELECT is not demonstrated by this router, while INSERT is. Any reconciliation/reporting SELECT must be separately identified and may justify a separate read-only role.
3. For rinovyx_commission_adjustments, only SELECT is demonstrated in the settlement-close path; the authority that creates/approves adjustments remains unidentified.
4. For disputes, suspensions and reminder log, no conclusion can be drawn from the inspected router. Do not deny required operations until all callers are found.
5. Statements and payment submissions require UPDATE in the inspected API; narrow UPDATE to the necessary columns where PostgreSQL column grants and query design permit.
6. Rate history requires INSERT and SELECT for the inspected API, with UPDATE/DELETE denied at database level. This should be reinforced with immutable-history controls and negative tests.

## 6. Acceptance tasks to complete the inventory

- Enumerate every file in src/api, src/services, src/workers, src/jobs, scripts and operational CLI paths on the exact baseline; search all SQL fragments and table identifiers.
- Trace imported repositories/helpers and dynamically assembled SQL, including audit sink, settlement services and dispute/suspension flows.
- Map each operation to route permission, tenant transaction boundary, RLS policy and required database privilege.
- Identify background workers separately; do not give their grants to the HTTP API role by default.
- Build positive integration tests for every required operation under the exact runtime role.
- Build negative tests for forbidden UPDATE/DELETE/DDL, cross-tenant access and unapproved function execution.
- Only after complete caller coverage, produce executable GRANT/REVOKE scripts for a disposable database and verify effective privileges from catalogs.

## 7. Disposition

**Status: PARTIAL INVENTORY COMPLETE — FULL REPOSITORY CALLER COVERAGE NOT PROVEN; GRANT MATRIX REMAINS PROVISIONAL.**

No grant/revoke statements, code changes, migrations, role creation, credential changes, database provisioning, staging operations, merge, release, provider activation or financial operations are authorized.