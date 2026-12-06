# RINOVYX — Financial Remediation and Acceptance Matrix

- Document ID: RINOVYX-FIN-REMEDIATION-001
- Revision: R0.1
- Status: DRAFT — READ-ONLY AUDIT BASELINE; NOT FOUNDER-APPROVED
- Evidence repository: `hamidyaghobi70-beep/infinyx`
- Code baseline: PR #143 head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`
- Documentation branch: `docs/rinovyx-documentation-reorganization`
- Review date: 2026-12-07
- Release / merge decision: HOLD

## 1. Purpose and scope

This document consolidates the financial transaction, PostgreSQL migration, and runtime-role findings observed in the exact code baseline above. It defines testable acceptance criteria and evidence required for closure. It is an audit/remediation specification only; it does not modify application code or authorize a merge, migration, staging provision, deployment, release, provider activation, or financial operation.

The review distinguishes:
- existing unit-level transaction and audit-sink failure coverage;
- existing PostgreSQL financial journey and concurrency coverage;
- missing integrated failure-injection and race coverage;
- migration rollback data-loss risks;
- runtime database privilege facts that cannot be proven without a provisioned staging database.

## 2. Existing evidence

### 2.1 Transaction boundary

`test/security/tenant-transaction.test.ts` includes tests for repository failure rollback, sanitized query failure rollback, a swallowed query failure still forcing rollback, rollback failure causing pooled-client destruction, and tenant-context setup failure cleanup.

Relevant tests include:
- `rolls back and releases when repository work fails`;
- `sanitizes database query errors and rolls back`;
- `rolls back if repository code catches a failed query`;
- `destroys the pooled client if rollback fails`.

### 2.2 Audit persistence

`test/security/postgres-security-audit-sink.test.ts` includes tenant transaction-context checks, global audit insert failure rollback, and client discard when rollback fails. These tests establish sink and transaction-boundary behavior in isolation; they do not by themselves prove that every financial route rolls back all business rows when its audit insert fails.

### 2.3 PostgreSQL financial integration

`test/security/postgres-rls.integration.test.ts` includes:
- complete manual suspension, payment and reactivation under PostgreSQL RLS;
- disputed commission handling and approval remaining financially inert;
- versioned commission-rate application to assessment and ledger metadata;
- approved adjustment posting and credit carry-forward;
- campaign-to-order-to-commission and manual-settlement journey;
- concurrent duplicate settlement-close requests, asserting both requests return success and identical statements;
- sequential replay of a payment request using the same idempotency key;
- self-verification denial and independent verifier success in the payment flow.

This is meaningful end-to-end financial coverage. The remaining gap is narrowly defined below; it is not an absence of financial PostgreSQL integration tests.

## 3. Financial acceptance matrix

Status meanings:
- **EXISTS** — direct relevant test evidence is present.
- **PARTIAL** — related lower-level or adjacent coverage exists, but the required integrated assertion is absent.
- **MISSING** — no matching test was identified in the reviewed baseline.

| ID | Required scenario and acceptance assertion | Current evidence | Status |
|---|---|---|---|
| FIN-AT-01 | Force ledger insertion to fail after a payment/settlement state change. Assert the state change, ledger row, statement mutation and audit row all roll back; no partial financial state remains. | Tenant transaction rollback and audit-sink failure are tested separately; no route-level financial failure injection was identified. | PARTIAL |
| FIN-AT-02 | Force audit insertion to fail during payment verification and settlement close. Assert every business mutation and ledger write in that operation rolls back. | Audit sink failure and rollback are tested in isolation; no integrated financial-route failure assertion identified. | PARTIAL |
| FIN-AT-03 | Fail a settlement item/ledger write part-way through statement materialization. Assert no partial statement, items, allocations, ledger or audit records survive. | Concurrent settlement close is covered; mid-operation failure atomicity was not identified. | MISSING |
| FIN-AT-04 | Submit two concurrent payment requests for the same statement using different idempotency keys. Assert at most one pending submission is created and the other request returns the documented conflict/result; no duplicate audit/financial effects. | Sequential same-key replay and the database uniqueness/active-submission guards are covered by existing implementation/tests. Different-key concurrency was not identified. | PARTIAL |
| FIN-AT-05 | Race Verify against Reject for the same submitted payment. Assert exactly one legal terminal transition wins; the losing request observes the final state and creates no second ledger/audit effect. | Verify and Reject state checks/row locks exist in route code; a concurrent race test was not identified. | PARTIAL |
| FIN-AT-06 | Replay Verify after a successful verification, including concurrent/retried requests. Assert no duplicate ledger posting, statement mutation or audit event. | Sequential request idempotency is covered for payment submission, not specifically for repeated verification. | MISSING |
| FIN-AT-07 | Force rollback itself to fail after a database operation error. Assert the client is destroyed/discarded and never returned as a healthy pooled connection. | Directly covered in tenant transaction and audit sink unit tests. | EXISTS |

### Test implementation notes

For FIN-AT-01 through FIN-AT-06, prefer PostgreSQL integration tests with deterministic failpoints or controlled database constraints/triggers scoped to test fixtures. Do not introduce production fail-open hooks. Assertions must inspect persisted rows using a privileged test connection after the request completes. Verify both row counts and state values, and ensure the test database is isolated and synthetic-only.

Concurrency tests must use barriers/latches rather than timing sleeps. Assert final persisted state, not merely HTTP response codes. For idempotent outcomes, assert exactly one authoritative financial ledger entry and the expected audit-event cardinality.

## 4. Migration rollback review

The reviewed migration files at the baseline SHA show the following:

| Migration | Observed down behavior | Required remediation / acceptance |
|---|---|---|
| 030 — daily settlement ledger | Drops the financial ledger, reminder log, suspensions, payment submissions, settlement items/statements and commission assessments without a data-presence guard. | P0. Add a fail-closed data-preservation guard or formally make this migration forward-only with a tested, separately approved recovery path. Test populated-table rollback refusal. |
| 031 — settlement idempotency guards | Drops the unique idempotency index and removes the idempotency-key column. | P1. Prevent rollback on retained payment data or provide a reviewed preservation/reconstruction strategy; test populated-table refusal. |
| 032 — commission disputes | Drops dispute indexes and the dispute table without a data-presence guard. | P0. Preserve dispute history; refuse destructive rollback when records exist. |
| 033 — financial adjustments | Existing down path checks for records and raises rather than dropping populated financial adjustment data. | Positive precedent. Preserve and test this fail-closed behavior. |
| 034 — store commission rate rules | Drops the rate-rule table without a data-presence guard; the up migration has no DB-level UPDATE/DELETE immutability trigger. | P0. Protect retained rate history on down; add database-level immutability and negative UPDATE/DELETE tests, subject to least-privilege role design. |
| 035 — suspension cutoff reference | Before dropping the new column, raises `minimum_until` to at least `suspended_at`, then restores the legacy constraint. | No destructive data-loss defect identified in the reviewed down logic. Retain regression coverage for the semantic transformation. |
| 036 — disputed statement amounts | Drops the disputed-amount column and its constraints. | P1. Refuse rollback if non-default disputed amounts exist, or provide an explicitly approved preservation strategy. |
| 037 — payment submitter separation | Drops the submitter identity column and verifier-separation constraint. | P1. Refuse rollback when submitter attribution exists or define a safe, reviewed recovery path. |

Migration 030's current down implementation is a direct data-loss hazard on any database containing retained financial records. Migration 032 and 034 similarly remove financial history. Migration 031, 036 and 037 can erase important idempotency, dispute-accounting, or actor-attribution state. A written operational prohibition is necessary but is not equivalent to an executable database guard.

### Migration acceptance gates

1. Run the complete migration chain 030–038 against a disposable PostgreSQL database with synthetic records in every affected table.
2. Attempt each down migration against populated tables and assert it fails closed without deleting or altering retained records.
3. Verify any permitted rollback preserves documented invariants and data.
4. Run the approved forward-only recovery procedure separately.
5. Re-run the complete up chain after the rollback/recovery exercise and verify schema, constraints, triggers, RLS and indexes.
6. Never run destructive rollback experiments against persistent staging or production data.

## 5. Commission-rate history immutability

Migration 034 creates tenant-scoped RLS, a tenant/version uniqueness constraint and rate bounds. The reviewed migration does not create a trigger preventing UPDATE or DELETE. Existing API behavior appends versions; the integration test verifies application of a versioned rate. The test role receives SELECT and INSERT on this table, which is positive least-privilege evidence for that test role only.

Acceptance requires:
- database-level rejection of UPDATE and DELETE for rate-history rows, or a proven runtime privilege model that makes mutation impossible and is independently verified;
- negative PostgreSQL integration tests for both UPDATE and DELETE;
- proof that the actual runtime role is not table owner, superuser or BYPASSRLS;
- proof that only the intended append/read operations are granted.

Do not claim exploitability through the application API solely from the absence of a trigger; the reviewed test role does not have UPDATE or DELETE grants. This is a defense-in-depth and runtime-role verification gap.

## 6. Runtime database role verification

The reviewed repository contains a PostgreSQL test role configured as NOSUPERUSER and NOBYPASSRLS, with narrowly scoped grants in the integration-test setup. This does not establish the privileges of a future deployed `infinyx_app` role.

No real staging PostgreSQL instance is currently available for catalog-level verification. Before any staging traffic:
- verify `infinyx_app` is not a superuser, database owner, table owner or BYPASSRLS role;
- verify it cannot alter/drop protected tables, disable triggers, truncate financial/audit tables, or update/delete immutable history;
- verify it has only required schema/table/sequence/function privileges;
- verify required EXECUTE grants for Migration 038 lifecycle/session functions are present, and internal helper execution is not granted;
- capture and independently review the effective role membership and privilege catalog output.

Migration 038 requires EXECUTE on `public.lock_active_external_identity_lifecycle(uuid, text, text)` and `public.user_session_security_generation_matches(uuid, integer)` for the restricted runtime role. If `infinyx_app` is created after migration 038, the runbook requires explicit grants before authenticated traffic. The internal `lock_user_session_security(uuid,uuid)` helper must remain non-executable by the runtime role.

## 7. Priority and closure order

### P0 — blocks merge-readiness recommendation
1. Migration 030 retained-financial-data rollback protection.
2. Migration 032 dispute-history rollback protection.
3. Migration 034 rate-history rollback protection and immutability.
4. FIN-AT-01, FIN-AT-02 and FIN-AT-03 integrated failure-atomicity evidence.
5. Actual runtime role privilege verification before staging traffic.

### P1 — required before persistent private staging
1. Migration 031 idempotency-key rollback protection.
2. Migration 036 disputed-amount rollback protection.
3. Migration 037 submitter-attribution rollback protection.
4. FIN-AT-04, FIN-AT-05 and FIN-AT-06 concurrency/replay evidence.
5. Full 030–038 migration rehearsal and verified backup/restore.

### P2 — hardening and operational evidence
1. Regression coverage for Migration 035 semantic rollback behavior.
2. Evidence capture and review of runtime privilege catalog.
3. Explicit operational procedure for forward correction and recovery.

## 8. Current PR and CI snapshot

At the review point on 2026-12-07:
- PR #143 is Open, Draft and Unmerged at head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`.
- PR #156 is Open, Draft and Unmerged at head `da85ba7ae02310d40dbdab4ed6642e7f222a5961`, based on PR #143's head.
- PR #143 pull-request CI and Browser E2E runs for the exact recorded SHA completed successfully.
- PR #156 pull-request CI for the exact recorded SHA completed successfully.
- Green CI is necessary evidence, not Founder approval or merge authorization.
- The #156 remediation is not integrated into #143 until its dependency is merged through an explicitly approved process.

## 9. Governance and authorization

This document is a draft technical acceptance specification. It does not:
- approve PR #143 or PR #156;
- authorize code changes to financial routes or migrations;
- authorize merge, release, deployment or Staging provisioning;
- authorize execution of database migrations;
- authorize real customer data, payment processing, settlement or other financial operations;
- approve any paid infrastructure or provider.

Each remediation must be implemented on an isolated branch, tested against the exact target SHA, and independently audited. Founder approval must be recorded separately for any implementation scope that has not already been authorized. Merge and deployment remain separate decisions.
