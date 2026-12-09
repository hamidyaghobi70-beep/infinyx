# RINOVYX — Subscription Refund PostgreSQL Adapter Contract

**Document ID:** RINOVYX-SUBSCRIPTION-REFUND-POSTGRES-ADAPTER-CONTRACT-001  
**Revision:** R0.1.0  
**Status:** DRAFT — NOT APPROVED — DESIGN ONLY  
**Target branch:** `feature/rinovyx-hybrid-revenue-architecture`  
**Release status:** HOLD

## 1. Purpose and boundary

Define the persistence contract required to implement `SubscriptionRefundUnitOfWork` and `SubscriptionRefundTransaction` against PostgreSQL. This document is a design artifact only. It does not define executable DDL, create tables, authorize a migration, change roles/RLS/grants, connect a database, or authorize provider/financial operations.

The adapter must use the existing authenticated tenant transaction boundary. It must not create a second pool or bypass tenant binding.

## 2. Required invariants

1. Every operation executes inside one tenant-bound database transaction.
2. Tenant identity comes only from the authenticated server-side principal and transaction context, never from a client-supplied role or arbitrary tenant selector.
3. Every read and write includes explicit tenant predicates; RLS remains an independent defense.
4. Refund request, idempotency identity, and initial audit event commit atomically.
5. Refund state CAS and its audit event commit atomically.
6. Cumulative refund reservations are serialized on the verified original-payment row.
7. Idempotency uniqueness is independent of the original-payment lock.
8. No provider I/O, payout, collection, or external side effect occurs inside this adapter or a retried database transaction.
9. Unknown provider outcomes remain reserved; no retry or completion is inferred here.

## 3. Idempotency uniqueness boundary

The persistence design must enforce a database uniqueness boundary on the pair:

- authenticated tenant identity;
- idempotency key.

The constraint must not be limited to payment identity. Two requests with the same tenant/key but different original payments must still conflict. Different tenants may use the same key without seeing or learning about each other's records.

The unique identity may be stored on the refund request row or a dedicated idempotency record, but the choice must preserve atomic insertion with the refund request and audit. If a separate record is used, it must carry tenant ownership and a stable reference to the refund request.

### 3.1 Insert and conflict handling

The implementation must not rely on a pre-insert lookup as the concurrency guarantee. The lookup is an optimization only.

The final insert path must let PostgreSQL arbitrate the unique-key race. A suitable implementation pattern is an insert using the tenant-scoped unique constraint with `ON CONFLICT DO NOTHING RETURNING`, followed, when no row is returned, by a fresh tenant-scoped read in the same transaction under READ COMMITTED semantics. The exact SQL and constraint name remain subject to the approved schema.

- If the winning row is visible to the same tenant and its canonical immutable payload fingerprint matches, return `idempotent_replay` with the original persisted request.
- If the fingerprint differs, return `idempotency_conflict`.
- If the conflict is reported but no same-tenant row can be read, fail closed with a classified repository boundary/integrity error. Do not reveal another tenant's data.
- Unexpected unique violations, serialization failures, deadlocks, and connection failures must not be silently translated into replay.
- If a savepoint or another conflict-recovery mechanism is needed by the chosen SQL path, it must be specified and tested; do not assume a transaction remains usable after an uncaught PostgreSQL constraint error.

The application service already performs lookup before and after the original-payment lock. Those checks improve the common path but do not replace this database uniqueness invariant.

## 4. Canonical payload fingerprint

The current service fingerprints the immutable commercial identity fields:

`[tenantId, invoiceId, originalPaymentEventId, amountMinorUnits, currencyCode]`

The adapter must persist and compare the exact 64-character SHA-256 hex digest supplied by the application service, without recomputing it from untrusted or differently normalized fields. Any future change to the canonical tuple is a domain contract revision and must be versioned deliberately.

Generated refund IDs, audit IDs, correlation IDs, actor metadata, and request timestamps are not part of the current immutable payload fingerprint. A replay must return the original persisted request and must not append a second audit event.

## 5. Original-payment reservation serialization

For a new idempotency identity:

1. Perform tenant-scoped idempotency lookup.
2. Lock the verified original payment row using tenant, invoice, and payment-event identity.
3. Recheck the idempotency identity after the lock.
4. Read the sum of reserved refund amounts in a subsequent statement.
5. Validate currency and amount bounds.
6. Insert refund request/idempotency identity and initial audit atomically.
7. Commit.

The original-payment row lock serializes different refund keys against the same payment. It does not serialize identical idempotency keys that reference different payments; Section 3 is mandatory for that race.

For READ COMMITTED, the reservation aggregate must be a statement executed after acquiring the payment-row lock. If another isolation level is selected, snapshot visibility and serialization retry behavior must be separately specified and tested.

## 6. Transaction methods

### 6.1 `lockOriginalPayment`

- Use tenant-bound transaction context and explicit tenant, invoice, and payment-event predicates.
- Lock the canonical payment row until transaction end.
- Return only the minimal verified payment snapshot required by the domain service.
- Missing, foreign-tenant, or RLS-hidden rows must not disclose existence.

### 6.2 `getReservedRefundTotal`

- Aggregate only the same tenant, invoice, and original payment.
- Include `requested`, `approved`, `handoff_started`, `unknown_outcome`, and `succeeded`.
- Exclude `rejected`, `failed`, and `cancelled`.
- Return a decimal integer string; never convert minor units through JavaScript floating-point arithmetic.

### 6.3 `findByIdempotencyKey`

- Always include tenant predicate.
- Return request plus persisted fingerprint.
- Must not use an unscoped/global lookup or expose cross-tenant existence.

### 6.4 `createWithAudit`

- Atomically persist request, idempotency identity, fingerprint, and initial audit.
- Enforce tenant/key uniqueness at the database boundary.
- Resolve a uniqueness race according to Section 3.
- A failed audit insert must roll back the request and idempotency identity.
- Never treat a generic database error as a duplicate.

### 6.5 `compareAndSwapWithAudit`

- Update only the tenant/request row matching expected version.
- Append the transition audit in the same transaction.
- A stale version returns false and appends no audit.
- An audit failure rolls back the version/state update.
- Validate audit tenant, request, previous/resulting versions, actor, action, correlation ID, and timestamp before commit.

## 7. Error classification

The adapter should expose domain-level outcomes only for recognized conditions:

| Database condition | Required behavior |
|---|---|
| Expected tenant/key unique conflict | Read same-tenant winner; compare fingerprint; replay or conflict |
| CAS affects zero rows | Return version conflict |
| Payment row not visible under tenant scope | Return not found |
| Recognized serialization/deadlock failure | Propagate a typed retryable transaction error to the outer transaction policy |
| Audit constraint/insert failure | Abort transaction; propagate failure |
| Unclassified unique/check/FK/connection error | Abort and propagate; never label as replay |

Whole-transaction retries, if later approved, must be bounded, apply only to recognized retryable SQLSTATEs, and rerun the entire transaction. They must not enclose provider calls.

## 8. Authorization and audit

Authorization for refund commands remains inside the same tenant transaction and must use trusted server-side permission state. The adapter does not define platform roles or grant new permissions.

Creation and transition audit rows are append-only by application contract. No adapter method may rewrite or delete audit history. Role, ownership, grants, RLS, and append-only enforcement require a separate reviewed schema/security design and explicit approval.

## 9. Required implementation tests

In addition to PG-RF-01 through PG-RF-13 in `RINOVYX-SUBSCRIPTION-REFUND-PG-TEST-PLAN-001.md`, implementation review must verify:

- Same tenant/key across different payments is arbitrated by the unique constraint, not by payment-row locking.
- Same key/same fingerprint returns the exact winning persisted request with no second audit.
- Same key/different fingerprint returns conflict with no second request/audit.
- Same key used by different tenants remains isolated under the ordinary application role and RLS.
- An audit failure after request insertion rolls back request and idempotency identity.
- Unexpected unique violations are not misclassified as idempotent replay.
- A conflict followed by a tenant-scoped read behaves correctly under the chosen isolation level.
- No external provider method is called during any database retry or rollback.

Use independent PostgreSQL connections and deterministic concurrency barriers. Fake repositories and mocked query clients are not PostgreSQL evidence.

## 10. Decisions still open

- Physical representation of idempotency identity (request-row columns versus dedicated record).
- Exact schema/table/constraint names and key lengths.
- Approved transaction isolation level and retry policy.
- Existing authenticated tenant transaction helper's compatibility with required isolation and retry semantics.
- Database role and RLS details, including conflict visibility behavior.
- PostgreSQL integration environment and failure-injection mechanism.

Do not guess these decisions in code.

## 11. Explicit non-authorization

This document does not authorize:

- Creating refund tables, indexes, constraints, triggers, or migrations.
- Implementing or wiring a PostgreSQL refund adapter.
- Changing database roles, grants, ownership, RLS, SECURITY DEFINER/INVOKER, or transaction isolation configuration.
- Running PostgreSQL migrations or integration tests against a persistent environment.
- Connecting payment providers, initiating refunds, payouts, collections, or other financial operations.
- Activating workers/schedulers, production endpoints, deployment, release, or customer onboarding.

All such work remains HOLD pending explicit Founder approval.
