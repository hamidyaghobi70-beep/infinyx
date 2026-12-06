# RINOVYX — Financial Data Caller Inventory

- Document ID: RINOVYX-FIN-CALLER-INVENTORY-001
- Revision: R0.2
- Status: DRAFT — READ-ONLY SOURCE INVENTORY; NOT FOUNDER-APPROVED
- Source baseline: PR #143 head a822257c4fd3bc3f119e199c0e299d393fc8fa1c
- Review date: 2026-12-07

## 1. Scope

This revision expands the source inventory across all 13 RINOVYX API routers and the persistence/security files present in the exact PR #143 tree. Baseline tree contained 254 files and no src/workers, src/jobs, or services directory; scripts contained only the two OIDC/browser test scripts. This is evidence about the inspected commit tree, not a claim about future branches or dynamically supplied external processes. No code, database, ACL or role was changed.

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
| Dispute list / submit / review | rinovyx_commission_disputes; rinovyx_commission_assessments; rinovyx_daily_settlement_items; rinovyx_daily_settlement_statements; rinovyx_settlement_payment_submissions | SELECT, INSERT dispute; UPDATE dispute, assessment and statement; SELECT settlement items and verified payments. |
| Adjustment list / propose / approve / post | rinovyx_commission_adjustments; rinovyx_commission_disputes; rinovyx_commission_assessments; rinovyx_daily_settlement_statements; rinovyx_settlement_payment_submissions; rinovyx_financial_ledger | SELECT/INSERT/UPDATE adjustments; SELECT/UPDATE dispute and assessment; INSERT ledger; UPDATE statement; SELECT verified payments. |
| Suspension start / reactivate | rinovyx_merchant_service_suspensions; rinovyx_daily_settlement_statements | SELECT/INSERT/UPDATE suspension; SELECT statements. |
| Customer acquisition attribution gate | rinovyx_merchant_service_suspensions | SELECT active suspension (FOR SHARE) before attributed customer creation. |
| Marketing service gate | rinovyx_merchant_service_suspensions | SELECT active suspension before marketing operations. |

All listed operations are executed through runAuthorizedTenantOperation and tenant transaction context in the inspected router. This is application authorization evidence, not proof of the database role's effective grants.

## 3. Table-by-table observed caller coverage

| Table | Observed API caller | Observed operations | Confidence / unresolved callers |
|---|---|---|---|
| rinovyx_store_commission_rate_rules | Rates, assessment | SELECT, INSERT | Direct router call sites confirmed. No UPDATE/DELETE call observed. |
| rinovyx_commission_assessments | Assess, settlement close | SELECT, INSERT | Direct router call sites confirmed. No UPDATE/DELETE call observed. |
| rinovyx_daily_settlement_statements | Statements read, assess, close, payment submit, verify | SELECT, INSERT, UPDATE | Direct router call sites confirmed. No DELETE call observed. |
| rinovyx_daily_settlement_items | Settlement close | INSERT | SELECT may be needed by uninspected read/reporting paths; not confirmed in this router excerpt. No UPDATE/DELETE observed. |
| rinovyx_settlement_payment_submissions | Statements read, payment submit, verify, reject | SELECT, INSERT, UPDATE | Direct router call sites confirmed. No DELETE observed. |
| rinovyx_financial_ledger | Assess, verify, adjustment post | INSERT | INSERT confirmed in three API workflows. No SELECT/UPDATE/DELETE found in inspected API routers. Other reporting/reconciliation readers remain unknown. |
| rinovyx_commission_adjustments | Settlement close, adjustment API | SELECT, INSERT, UPDATE | Proposal inserts; approval and posting update. No DELETE observed. |
| rinovyx_daily_settlement_adjustment_allocations | Settlement close | SELECT, INSERT | No UPDATE/DELETE observed. |
| rinovyx_commission_disputes | Dispute API, adjustment API | SELECT, INSERT, UPDATE | Direct API caller confirmed; no DELETE observed. |
| rinovyx_merchant_service_suspensions | None identified in inspected commission router | Unknown | Suspension lifecycle callers not yet inventoried. |
| rinovyx_settlement_reminder_log | None identified in inspected commission router | Unknown | Reminder scheduler/worker callers not yet inventoried. |

## 4. Cross-router findings and boundaries

- `src/api/rinovyx-dispute-router.ts` implements dispute read, submission and review. Dispute submission updates the assessment and may update the statement disputed amount; review updates dispute and assessment state and can adjust statement disputed amount after review.
- `src/api/rinovyx-adjustment-router.ts` implements adjustment proposal, approval and posting. Posting inserts the financial ledger entry, updates adjustment/dispute/assessment state, and may update statement state and disputed amount.
- `src/api/rinovyx-suspension-router.ts` implements manual start/reactivation. Its source comment explicitly states no scheduler or background worker is started by this router.
- `src/api/rinovyx-customer-router.ts` reads active suspension rows to block attributed acquisition while suspended. `src/api/rinovyx-marketing-router.ts` reads active suspension rows to block marketing services.
- `src/api/rinovyx-authenticated-router.ts` mounts commission, suspension, dispute and adjustment routers on the same supplied Pool. These API components therefore share the application pool configuration; this is not proof that external processes use the same credentials.
- Recursive tree at the exact baseline showed no `src/workers`, `src/jobs`, or `services` directory. No application SQL caller for `rinovyx_settlement_reminder_log` was found in the inspected tree. External scheduled processes cannot be ruled out by repository inspection.
- No other inspected API router (customer, dashboard, follow-up, marketing, order, store, workspace, tenant) referenced the other financial tables. Customer and marketing are the two additional suspension readers.

## 5. Non-financial dependencies visible in the routers

- orders: SELECT ... FOR UPDATE during commission assessment. The actual runtime role needs the corresponding tenant-scoped order access already required by this route; this matrix does not attempt to re-specify all platform tables.
- Security audit sink: privileged-action events are written through PostgresSecurityAuditSink and recordSecurityAuditEvent within the tenant transaction. Its target table and exact grants must be included in the full role inventory before a grant set is finalized.
- Tenant membership and authorization queries are mediated by runAuthorizedTenantOperation and tenant transaction infrastructure. Their database dependencies are outside the financial-table matrix.

## 6. Corrections to the proposed privilege matrix

1. `rinovyx_daily_settlement_items` is read by dispute submission and inserted by settlement close. API role therefore needs SELECT and INSERT; no UPDATE/DELETE observed.
2. `rinovyx_financial_ledger` has INSERT callers in assessment, payment verification and adjustment posting. No API-router SELECT caller was found; keep SELECT ungranted to API unless a separate reader is identified.
3. `rinovyx_commission_adjustments` requires SELECT, INSERT and UPDATE for the adjustment API and settlement-close reads; no DELETE caller observed.
4. `rinovyx_commission_disputes` requires SELECT/INSERT/UPDATE; `rinovyx_merchant_service_suspensions` requires SELECT/INSERT/UPDATE across suspension, customer and marketing routes. `rinovyx_settlement_reminder_log` has no observed in-repo caller; external worker status remains unknown.
5. Statements, payment submissions, disputes, assessments, adjustments and suspensions have UPDATE call sites. Narrow UPDATE to required columns where practical; avoid blanket write access to unrelated tables.
6. Rate history requires INSERT and SELECT for the inspected API, with UPDATE/DELETE denied at database level. This should be reinforced with immutable-history controls and negative tests.

## 7. Acceptance tasks to complete the inventory

- Confirm whether reminder-log processing is deferred or provided by an external scheduler; if external, inventory its identity, credential and required table operations.
- Trace imported repositories/helpers and dynamically assembled SQL, including audit sink, settlement services and dispute/suspension flows.
- Map each operation to route permission, tenant transaction boundary, RLS policy and required database privilege.
- Identify background workers separately; do not give their grants to the HTTP API role by default.
- Build positive integration tests for every required operation under the exact runtime role.
- Build negative tests for forbidden UPDATE/DELETE/DDL, cross-tenant access and unapproved function execution.
- Only after complete caller coverage, produce executable GRANT/REVOKE scripts for a disposable database and verify effective privileges from catalogs.

## 8. Disposition

**Status: API ROUTER INVENTORY COMPLETE FOR THE INSPECTED PR #143 TREE — EXTERNAL WORKER / OPERATIONAL CALLERS AND EFFECTIVE DATABASE PRIVILEGES REMAIN UNVERIFIED; GRANT MATRIX REMAINS PROVISIONAL.**

No grant/revoke statements, code changes, migrations, role creation, credential changes, database provisioning, staging operations, merge, release, provider activation or financial operations are authorized.