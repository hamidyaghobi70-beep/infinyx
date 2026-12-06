# RINOVYX — PostgreSQL Financial Test Traceability Matrix

- Document ID: RINOVYX-FIN-TEST-TRACE-001
- Revision: R0.1
- Status: DRAFT — READ-ONLY AUDIT RECORD; NOT FOUNDER-APPROVED
- Code evidence baseline: PR #143 head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`
- Main test file blob: `6fdc82e44e05d6afa7626006282693110a82d40d`
- Transaction unit test blob: `cf77ac98419e558439962864aa82445bc1749757`
- Review date: 2026-12-07

## 1. Scope

This document maps the existing PostgreSQL integration tests and transaction-boundary unit tests to the financial acceptance criteria and the migration remediation specification. Line references refer to the exact evidence baseline above. It is read-only; no tests, application code or migrations were changed.

## 2. Existing coverage — confirmed

| Area | Existing evidence | What it proves | What it does not prove |
|---|---|---|---|
| Test-role RLS posture | `test/security/postgres-rls.integration.test.ts:56-79` | Creates isolated LOGIN role with NOSUPERUSER, NOBYPASSRLS, NOCREATEDB, NOCREATEROLE; grants limited table permissions. | Does not prove actual future `infinyx_app` role ownership, memberships, effective grants or catalog state. |
| Rate history application | `postgres-rls.integration.test.ts:1581-1690` | Creates versioned 750 bps rate, applies it to an assessment, verifies ledger metadata. | No UPDATE/DELETE denial test for rate rows. Test role has SELECT/INSERT only on rate table, so privilege absence alone does not prove trigger immutability. |
| Dispute lifecycle and balance hold | `postgres-rls.integration.test.ts:1254-1535` | Exercises dispute submission, owner review, approval financially inert, disputed balance, partial payment and release after rejection. | Does not test rollback migration guards or concurrent review races. |
| Adjustment posting/idempotency | `postgres-rls.integration.test.ts:1692-1907` | Exercises dispute-to-adjustment lifecycle, proposal, separate approval, posting, repeated post idempotency, ledger and future settlement effect. | Does not test mid-transaction failure atomicity. |
| Adjustment immutability | `postgres-rls.integration.test.ts:1898-1906` | Under a test role deliberately granted UPDATE/DELETE on adjustments, UPDATE of immutable terms and DELETE of allocation rows are rejected by database triggers. | Does not test all possible privileged-role bypasses or production role grants. |
| Settlement close concurrency | `postgres-rls.integration.test.ts:2321-2328` | Two concurrent close requests return success and the same statement set. | Does not test partial materialization failure or all contention patterns. |
| Payment submission idempotency | `postgres-rls.integration.test.ts:1183-1228` and `2346-2364` | Sequential replay of the same idempotency key returns the original submission. | Does not test two simultaneous submissions with different keys against one statement, or same-key conflicting payload races. |
| Submitter/verifier separation | `postgres-rls.integration.test.ts:1190-1215` and `2366-2396` | Self-verification is rejected and a distinct user can verify. | Does not test concurrent Verify versus Reject or simultaneous repeated Verify. |
| Transaction rollback boundary | `test/security/tenant-transaction.test.ts:127-205` | Repository failure, query failure even when caught, rollback, context setup failure, and rollback-failure client destruction are tested. | It is a transaction-wrapper unit test, not a route-level financial failpoint test proving all business, ledger and audit rows roll back together. |

## 3. Acceptance criteria — current evidence status

| Criterion | Existing evidence | Status | Required additional proof |
|---|---|---|---|
| FIN-AT-01 Ledger write fails after payment state mutation | Route transaction structure and generic transaction wrapper tests | OPEN | PostgreSQL route-level injected ledger failure; assert payment, statement, ledger and audit unchanged. |
| FIN-AT-02 Audit persistence fails | Audit-sink and transaction-boundary tests separately | PARTIAL | Inject audit failure during real commission/payment route; assert all financial effects rolled back. |
| FIN-AT-03 Settlement item/materialization failure | Successful settlement close and concurrent close tests | OPEN | Fail an item/ledger write mid-close; assert no partial statement/items/assessment-state changes. |
| FIN-AT-04 Concurrent payment submissions, different idempotency keys | Sequential same-key replay | OPEN | Barrier-synchronized concurrent requests for one statement with different keys; assert only one accepted pending submission and consistent response. |
| FIN-AT-05 Verify-versus-Reject race | Distinct verifier and state checks | OPEN | Concurrent verify and reject for one submission; exactly one terminal transition wins; one coherent audit/ledger effect. |
| FIN-AT-06 Repeated/concurrent Verify | Sequential payment submission replay and adjustment-post replay | OPEN | Repeat and concurrently invoke Verify; assert exactly one state transition, ledger entry and audit event. |
| FIN-AT-07 Rollback failure/client discard | `tenant-transaction.test.ts:184-194` | COVERED AT WRAPPER LEVEL | Retain unit test; route-level tests should also assert no connection reuse after rollback failure where feasible. |

## 4. Migration guard test coverage

No migration-specific populated-data rollback guard tests were located in the reviewed test files. The migration remediation specification therefore requires a separate disposable-PostgreSQL migration suite for 030–037.

Priority tests:
- 030: each of seven tables populated independently; down refuses before any DDL.
- 031: existing payment idempotency keys and active suspension index are protected.
- 032: each dispute state blocks down.
- 033: populated adjustments/allocations and an `adjusted` dispute with empty adjustment tables each block down.
- 034: populated rate history blocks down; UPDATE and DELETE fail under intended DB role.
- 035: data-bearing down preserves legacy suspension invariants.
- 036: nonzero disputed amounts block down; zero-only values may permit disposable rollback.
- 037: populated submitter attribution blocks down; NULL-only records may permit disposable rollback.

These tests must run against a disposable database and must verify that a refused down leaves the migration version, schema objects and seeded records intact. The complete reverse chain and re-up must also be exercised.

## 5. Important interpretation of the rate-rule role test

The test role receives SELECT and INSERT on `rinovyx_store_commission_rate_rules` at line 73, but no UPDATE/DELETE. This is least privilege for that test identity. It does not demonstrate that an actual staging runtime role has the same grants, nor does it establish database-trigger immutability. The rate-history acceptance gap remains open until a negative mutation test is executed under the intended restricted application role and the real role's catalog grants are verified in an authorized Staging environment.

## 6. Disposition

The current PostgreSQL suite already provides meaningful integration evidence for the dispute lifecycle, rate application, adjustment posting, settlement-close concurrency, sequential payment idempotency, submitter/verifier separation and adjustment/allocation immutability.

The remaining test gaps are specific: financial route-level failure atomicity, concurrent different-key payment submission, Verify/Reject race, Verify replay cardinality, rate-history mutation denial, and populated-data migration rollback guards.

Overall disposition remains **HOLD — REVISE REQUIRED**. This is not a finding that the financial routes are generally untested or that all financial flows are broken.

## 7. Authorization

This is a read-only traceability record. It authorizes no implementation, test modification, migration execution, database provisioning, merge, deployment, release, provider activation or financial operation. Changes to migrations 030–037 require separate Founder approval. The previously authorized Migration 038 work remains limited to its explicitly approved scope.
