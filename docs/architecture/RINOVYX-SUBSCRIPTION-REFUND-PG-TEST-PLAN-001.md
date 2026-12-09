# RINOVYX — PostgreSQL Refund Integration Test Plan

**Document ID:** RINOVYX-SUBSCRIPTION-REFUND-PG-TEST-PLAN-001  
**Revision:** R0.1.0  
**Status:** DRAFT — NOT APPROVED — TEST PLAN ONLY  
**Target branch:** `feature/rinovyx-hybrid-revenue-architecture`  
**Release status:** HOLD

## 1. Purpose and boundary

This plan defines the database-level evidence required before a PostgreSQL refund persistence adapter can be considered. It is not a migration, schema definition, adapter implementation, database-role change, provider integration, or authorization to execute financial operations.

The current refund application service and fake repository tests establish application contracts only. Their in-memory transaction queue is not evidence of PostgreSQL locking, transaction rollback, RLS isolation, or unique-index race behavior.

## 2. Preconditions

Do not implement or run the PostgreSQL suite until the following are separately approved and available:

- Founder approval of the refund persistence schema and migration.
- An isolated, disposable PostgreSQL integration database provisioned by the existing CI integration environment.
- An explicitly provisioned non-owner application role with the intended RLS behavior; test setup must not silently broaden production grants.
- A reviewed adapter contract using the existing authenticated tenant transaction boundary.
- A cleanup strategy that drops only test-owned fixtures and role objects.

Until then, tests may be authored as a plan and existing fake/unit tests may be maintained. No refund table or migration is implied by this document.

## 3. Test fixture model

Use unique tenant IDs, user IDs, invoice IDs, payment-event IDs, refund IDs, and idempotency keys per test. Seed a verified original payment using the privileged fixture connection; execute application operations through the ordinary tenant-bound application connection. Keep the privileged connection out of the code path under test.

The original payment fixture must carry tenant, invoice, payment-event, provider namespace/account, amount in minor units, currency, and verified state. The test must assert that the ordinary app connection cannot observe or mutate another tenant's payment or refund records.

## 4. Required integration cases

### PG-RF-01 — Atomic initial request and audit

Create a refund request and initial audit event through one tenant transaction. Assert both rows are visible after commit and have matching tenant/request identity and expected initial version values.

### PG-RF-02 — Initial audit failure rolls back request

Install a test-only failure trigger or equivalent controlled database fault for the refund-audit insert. Attempt creation. Assert the transaction rolls back, leaving neither the refund request nor its idempotency identity persisted. Remove the fault in fixture cleanup.

### PG-RF-03 — Transition audit failure rolls back CAS

Create a request, then force its transition audit insert to fail. Assert the persisted status and version remain unchanged and no transition audit row exists. This must exercise a real PostgreSQL transaction, not a fake that throws before mutating memory.

### PG-RF-04 — Concurrent partial-refund reservation

Against one verified payment of 10,000 minor units, concurrently submit two distinct requests of 7,000 each through independent database connections. Both transactions must lock the same original-payment row before reading the reserved total. Exactly one request may commit; the other must return the defined limit-exceeded result. Assert the committed reservation sum is 7,000 and exactly one initial audit exists.

### PG-RF-05 — Same idempotency key, same immutable payload

Submit the same key and same immutable payload concurrently using separate connections. Exactly one request/audit pair may be created. The other call must return the original request as an idempotent replay. Assert one persisted request and one initial audit.

### PG-RF-06 — Same idempotency key, changed payload

Race two requests using the same tenant-scoped key but different immutable payload fingerprints. Exactly one payload wins; the other returns idempotency conflict. Assert no second request or audit was inserted. Repeat sequentially after creation to prove the conflict is stable.

### PG-RF-07 — Unknown provider outcome remains reserved

Persist a request in `unknown_outcome`. Attempt another partial refund whose amount would exceed the original payment when the unknown request is included. Assert the second request is rejected and the reservation remains unchanged. Do not call a provider.

### PG-RF-08 — Rejected/failed/cancelled reservations release capacity

Transition a request to each terminal non-reserving state allowed by the domain workflow and verify that the next reservation calculation excludes it. Keep `unknown_outcome` included.

### PG-RF-09 — Tenant isolation and non-disclosure

Use the app role and tenant context for tenant A to query/lock tenant B's payment and refund identifiers. Assert no foreign rows are returned or mutated and no error response discloses whether the foreign identifier exists. Verify direct tenant predicates and RLS both constrain reads/writes.

### PG-RF-10 — Optimistic version fencing

Race two state transitions using the same expected version. Exactly one CAS may succeed. The losing transition must append no audit. Verify one version increment and one transition audit.

### PG-RF-11 — Audit chain integrity

For creation and each successful transition, assert tenant, actor, action, correlation ID, occurred-at, previous version, and resulting version. Assert every successful aggregate version has exactly one corresponding audit event and failed transitions have none.

### PG-RF-12 — Provider I/O exclusion

Use a test provider spy or injected boundary and assert no provider method is called during request creation, approval, transaction retries, rollback, or reservation calculations. Provider handoff remains a separately authorized future workflow.


### PG-RF-13 — Same tenant idempotency key across different original payments

Concurrently submit two requests for the same tenant and idempotency key, but reference different verified original payments (and therefore do not contend on the same payment-row lock). Use independent PostgreSQL connections. Exactly one immutable payload may be committed. The losing request must resolve to the documented idempotent replay when its canonical payload fingerprint matches, or idempotency conflict when it differs. Assert one request row and one initial audit row for the key, and verify that a uniqueness race is handled without leaking another tenant's record or returning an unclassified database error. This case specifically proves that the idempotency uniqueness boundary is independent of the per-payment reservation lock.

## 5. Concurrency and transaction discipline

- Use independent PostgreSQL connections for race tests; do not serialize calls in JavaScript.
- Use bounded test timeouts and deterministic barriers so both operations reach the intended contention point.
- Assert lock ordering: tenant-bound transaction, idempotency lookup, original-payment row lock, idempotency recheck, reservation sum, request insert, audit insert, commit.
- Use the approved isolation level. Under READ COMMITTED, perform the reservation sum as a statement after acquiring the payment-row lock so a lock waiter sees the prior committed reservation.
- If SERIALIZABLE or REPEATABLE READ is selected, test recognized serialization failures and bounded whole-transaction retries. No provider side effect may be inside a retried transaction.
- Capture SQLSTATE and classify only expected uniqueness, serialization, and constraint outcomes. Unexpected database errors must fail the test.

## 6. Evidence required for completion

The test report must record the PostgreSQL server version, migration/schema revision under test, app role identity and RLS posture, test command, run URL/commit SHA, and per-case result. A passing fake test, mocked query client, or unit test is not a substitute for these database integration results.

## 7. Explicit non-authorization

This plan does not approve or authorize:

- Creating or executing refund migrations or tables.
- Changing database roles, grants, ownership, SECURITY DEFINER/INVOKER behavior, or RLS policies.
- Implementing or wiring a PostgreSQL refund adapter.
- Provider connection, refund handoff, payout, collection, or other financial action.
- Worker/scheduler activation, production exposure, deployment, release, or customer onboarding.

All such work remains HOLD pending explicit Founder approval.
