# RINOVYX — Financial Route Failure-Injection and Concurrency Test Design

- Document ID: RINOVYX-FIN-TEST-TRACE-001
- Revision: R0.2
- Status: DRAFT — READ-ONLY AUDIT DESIGN; NOT FOUNDER-APPROVED
- Code baseline: PR #143 head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`
- Commission router blob: `0bfd72a91b70b07af1ce69bd00ca964c3322ed16`
- Authorized operation blob: `e4fcf3978f9329b5974761775e1fe30a984bcf6e`
- Tenant transaction blob: `b80abc86fe24c3c0107bf62c1c48be153543abd5`
- PostgreSQL integration test blob: `6fdc82e44e05d6afa7626006282693110a82d40d`
- Review date: 2026-12-07

## 1. Purpose and boundary

R0.2 extends R0.1 by tracing the financial routes and transaction wrapper to exact failure and concurrency boundaries. It proposes tests only. No code, test, schema or migration was modified. All conclusions are limited to the cited source snapshot and do not establish behavior of a provisioned production/Staging database.

## 2. Transaction and audit architecture — confirmed from code

- `src/security/authorized-tenant-operation.ts:24-49`: authorization decision and route execute callback run inside `withTenantTransaction`; membership-denial audit is deliberately persisted after the tenant transaction rolls back.
- `src/persistence/tenant-transaction.ts:132-202`: begins transaction, establishes transaction-local tenant context, runs callback, refuses commit if a query failed, commits only after callback success, otherwise rolls back.
- `src/security/postgres-security-audit-sink.ts:25-54`: tenant-scoped audit writes require the active tenant transaction and use that transaction for INSERT. Audit insert failure is converted to an error.
- `src/api/rinovyx-commission-router.ts:625-670`: Verify updates payment state and statement state, inserts financial ledger row, then inserts audit event, all through the same transaction object.
- `src/api/rinovyx-commission-router.ts:324-411`: settlement close creates/locks statement, inserts items and adjustment allocations, updates statement totals/state, then records audit inside the same transaction.
- `src/api/rinovyx-commission-router.ts:521-539`: payment submission inserts the pending payment and its audit event inside the same transaction.

Implication: the code structure supports atomic rollback across these operations, provided the actual database connection and transaction semantics behave as expected. Route-level fault-injection is still required to prove the invariant end-to-end.

## 3. Exact failure-injection points

### FIN-AT-01 — Verify: ledger insert fails after state mutation

Route: `POST /commission/payment-submissions/:paymentSubmissionId/verify`

Inject a deterministic database error on the ledger INSERT at router lines 655–664, after:
1. payment submission is updated to `verified` at lines 625–630;
2. statement state is recalculated at lines 631–654.

Assertions after request failure:
- payment remains `submitted`;
- statement state and `settled_at` equal their pre-request values;
- no `settlement_verified` ledger row exists;
- no successful `rinovyx.payment_verification` audit row exists;
- a fresh connection can read the unchanged records.

### FIN-AT-02 — Verify: audit insert fails after ledger insert

Inject failure only for the tenant-scoped `security_audit_events` INSERT for resource `rinovyx.payment_verification`, at the audit call in router lines 665–670.

Assertions:
- payment and statement changes are rolled back;
- the ledger row inserted earlier in the same transaction is absent;
- successful verification audit row is absent;
- retry after removing the failpoint succeeds exactly once.

Also apply the same audit-failure pattern to payment submission (router lines 521–539) and settlement close (lines 406–412), because they have different write sets.

### FIN-AT-03 — Settlement close: item/allocation failure

Route: `POST /commission/settlements/close`

Two independent cases:
- Fail the `rinovyx_daily_settlement_items` INSERT at lines 346–355 after statement creation/lock.
- Fail the adjustment allocation INSERT at lines 383–389 after at least one prior item or allocation has been written.

Assertions:
- no newly materialized partial statement remains;
- no partial item/allocation set remains;
- assessment rows remain in their pre-close state;
- no successful settlement audit event exists;
- a clean retry produces exactly one coherent statement and complete item/allocation set.

### FIN-AT-04 — Concurrent payment submissions with different keys

Route: `POST /commission/statements/:statementId/payment-submissions`

Relevant serialization in router lines 453–455 and 479–505:
- per-idempotency-key advisory lock;
- then shared settlement-date advisory lock;
- then statement row lock;
- then check for an existing `submitted` payment.

Test:
- create one closed statement with a positive payable amount;
- concurrently submit two valid requests for the exact remaining amount, each with a different idempotency key;
- synchronize requests so both begin before either completes.

Expected invariant:
- exactly one request creates a pending submission;
- the other receives the pending-exists conflict;
- exactly one submitted row exists for the statement;
- only one successful payment-submission audit event exists.

The code's shared settlement lock suggests these requests serialize. The concurrency test is still mandatory.

### FIN-AT-05 — Verify versus Reject race

Routes:
- Verify: router lines 575–670;
- Reject: router lines 701–723.

Both lock the target payment row using `FOR UPDATE`. Verify additionally takes the settlement advisory lock before its row lock. Reject does not take that advisory lock, but it does take the same payment-row lock.

Test:
- concurrently submit Verify as a distinct authorized verifier and Reject as an authorized manager for the same `submitted` payment;
- repeat with reversed scheduling and under a barrier.

Expected invariant:
- exactly one terminal state wins: `verified` or `rejected`;
- never both;
- if verified: exactly one ledger entry and one successful verification audit;
- if rejected: no verification ledger entry and exactly one rejection audit;
- loser receives a non-success conflict or idempotent response consistent with the resulting state.

The row lock and state checks provide a plausible serialization mechanism; a race test is required to validate the full behavior.

### FIN-AT-06 — Repeated and concurrent Verify

Router lines 615–617 return `already_verified` before any state mutation, ledger insert or success audit call.

Tests:
- sequentially verify the same already-verified payment several times;
- concurrently issue multiple Verify requests for the same submitted payment using distinct authorized verifier principals;
- assert one state transition, one `settlement_verified` ledger row, one successful verification audit row, and idempotent success responses for retries.

Existing integration evidence covers self-verification denial and a successful distinct-verifier path, but not this repeated/concurrent cardinality invariant.

### FIN-AT-07 — Rollback failure and pool safety

Existing unit test `test/security/tenant-transaction.test.ts:184-194` explicitly checks that a client is destroyed if ROLLBACK fails. Retain it.

Add or retain an integration-level pool-health check where practical:
- force a transaction failure and then a rollback failure on a dedicated disposable connection;
- prove that connection is not returned as reusable;
- prove a subsequent operation obtains a clean connection and does not inherit tenant/session state.

Do not attempt this against a persistent or live database.

## 4. Lock-order and concurrency review notes

- Payment submission: idempotency advisory lock → settlement advisory lock → statement row lock.
- Verify: settlement advisory lock → payment and statement row locks.
- Reject: payment row lock only.
- Settlement close: settlement advisory lock → statement row lock → assessment/item/adjustment work.

No definitive deadlock is established from these inspected paths. Reject's omission of the settlement advisory lock is not, by itself, proof of a defect because it serializes on the same payment row and does not mutate settlement totals. Nevertheless, race tests should include Reject versus Verify and Reject versus a repeated submission attempt. PostgreSQL deadlock/serialization errors must be surfaced as failed operations, never reported as successful financial transitions.

## 5. Existing tests reusable without rewriting

- `test/security/postgres-rls.integration.test.ts:1117-1251`: full suspension/payment/verification/reactivation path and sequential idempotent replay.
- `postgres-rls.integration.test.ts:1254-1535`: dispute lifecycle and financially inert approval.
- `postgres-rls.integration.test.ts:1692-1907`: adjustment posting, repeated post, ledger and allocation immutability.
- `postgres-rls.integration.test.ts:2321-2328`: concurrent settlement close.
- `postgres-rls.integration.test.ts:2346-2396`: payment submission replay, self-verification denial and independent verification.
- `test/security/tenant-transaction.test.ts:127-205`: rollback, failed query, and client discard behavior.
- `test/security/postgres-rls.integration.test.ts:56-79`: isolated restricted test role setup.

These are reusable fixtures and assertions, not substitutes for the missing fault-injection and race cases.

## 6. Migration rollback test suite remains separate

Nothing in the inspected commission router or tenant transaction tests proves populated-data rollback safety for migrations 030–037. Implement the separate disposable-PostgreSQL migration suite specified in RINOVYX-MIGRATION-REMEDIATION-SPEC-001-R0.1. Do not mix migration-down tests into financial HTTP route tests.

## 7. Priority order

1. P0: FIN-AT-01 and FIN-AT-02 on Verify, because they test the critical state → statement → ledger → audit atomic boundary.
2. P0: FIN-AT-03 settlement partial-write rollback.
3. P0: FIN-AT-04 different-key concurrent submissions.
4. P0: FIN-AT-05 Verify/Reject race and FIN-AT-06 repeated/concurrent Verify cardinality.
5. P1: FIN-AT-07 dedicated pool-health integration proof.
6. Separate P0 migration rollback guard suite for destructive migrations, according to the migration remediation specification.

## 8. Disposition and authorization

Current design review: **HOLD — TEST EVIDENCE INCOMPLETE**. The code's transaction boundaries and lock strategy are coherent on inspection, but critical financial atomicity and race behavior have not yet been demonstrated by the required tests.

This document grants no authorization to modify code/tests/migrations, run migrations, provision databases, deploy, merge, release, activate providers/agents, or perform financial operations. Existing explicit authorization for Migration 038 remains confined to that migration and its approved branch/PR scope. Changes to migrations 030–037 require separate Founder approval.
