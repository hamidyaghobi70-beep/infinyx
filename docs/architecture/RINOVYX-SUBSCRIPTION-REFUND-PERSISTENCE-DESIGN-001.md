# RINOVYX — Subscription Refund Persistence Design

**Document ID:** RINOVYX-SUBSCRIPTION-REFUND-PERSISTENCE-DESIGN-001  
**Revision:** R0.1.0  
**Status:** DRAFT — NOT APPROVED — DESIGN ONLY  
**Target branch:** `feature/rinovyx-hybrid-revenue-architecture`  
**Release status:** HOLD

## 1. Purpose and boundary

This document specifies the persistence contract required by the refund-request domain code. It is a design artifact only. It does not create or authorize a migration, database object, role, grant, RLS policy, provider connection, refund handoff, or financial operation.

The refund workflow records an internal request and reserves part of an already verified subscription payment. It does not itself send money, issue a provider refund, change an invoice, reverse a subscription payment, change subscription entitlements, or write to the commission ledger.

## 2. Required invariants

1. Every request, payment reference, idempotency identity, and audit event is tenant-scoped.
2. The original payment must belong to the authenticated tenant and invoice, have verification state `verified`, and match the requested currency.
3. Refund amount is a positive integer in minor units and must not exceed the original verified payment amount.
4. The cumulative amount reserved for one original payment must never exceed that payment amount.
5. Reservations include `requested`, `approved`, `handoff_started`, `unknown_outcome`, and `succeeded`. They exclude `rejected`, `failed`, and `cancelled`.
6. `unknown_outcome` remains reserved. It must not be released or retried blindly; reconciliation is required.
7. A tenant-scoped idempotency key is unique. Reuse with the same immutable payload returns the original request; reuse with a different payload returns a conflict.
8. Request insertion, idempotency identity, and initial audit insertion are atomic.
9. Every state transition uses optimistic version fencing and appends its audit event in the same transaction.
10. Provider handoff and provider-result recording require a separately authorized trusted boundary. This design does not authorize either operation.

## 3. Proposed persistence records

The existing schema draft defines verified subscription payment evidence in `rinovyx_subscription_payment_events`. It does not yet define refund request or refund audit tables. The following are logical proposals, not executable SQL or migration instructions.

### 3.1 Refund request

Proposed relation: `rinovyx_subscription_refund_requests`.

Required attributes:

- `tenant_id`, `refund_request_id`
- `invoice_id`, `original_payment_event_id`
- `provider_namespace`, `provider_account_ref`
- `amount_minor_units` as a positive integer
- `original_payment_amount_minor_units` as an immutable verified-payment snapshot
- `currency_code`
- `status` constrained to the refund workflow states
- `provider_refund_reference`, nullable and populated only by trusted reconciliation
- `idempotency_key`
- `payload_fingerprint` (SHA-256 hex digest of canonical immutable request fields)
- `version`, `created_at`, `updated_at`

Required uniqueness and references:

- Primary key: `(tenant_id, refund_request_id)`.
- Unique idempotency identity: `(tenant_id, idempotency_key)`.
- Composite foreign key to the original payment event using tenant, invoice, and payment-event identity.
- Restrict deletion of referenced invoice/payment evidence and refund records.
- Check positive refund amount and valid currency code.
- Keep the original-payment snapshot immutable after creation.

### 3.2 Refund audit event

Proposed relation: `rinovyx_subscription_refund_audit_events`.

Required attributes:

- `tenant_id`, `event_id`, `refund_request_id`
- actor identity and actor type
- action
- previous and resulting aggregate versions
- occurred-at timestamp and correlation ID

The audit event must be inserted in the same transaction as the corresponding request insert or state transition. Audit rows are append-only by application contract; enforcement mechanism and privileged access require separate security review.

## 4. Concurrency algorithm

All operations execute inside the existing tenant-bound transaction helper. The application must explicitly choose and verify an isolation strategy compatible with the algorithm below.

For request creation:

1. Validate input shape and compute the canonical payload fingerprint.
2. Check the tenant-scoped idempotency key. If present, compare fingerprints and return replay or conflict.
3. Lock the verified original payment row using a tenant-, invoice-, and payment-event-scoped `SELECT ... FOR UPDATE`.
4. Recheck the idempotency key after obtaining the payment lock. This closes the race between same-key requests.
5. Sum all reserved refund amounts for the same tenant, invoice, and payment event using the reservation-state set in section 2.
6. Reject if `reserved_total + requested_amount > original_payment_amount`.
7. Insert the refund request and its idempotency identity.
8. Insert the initial audit event.
9. Commit both inserts together.

The original payment row is the serialization mutex for all partial-refund reservations against that payment. Every writer must lock the same row before reading the reservation total. A writer that bypasses this protocol invalidates the invariant.

### Isolation requirement

Under PostgreSQL READ COMMITTED, a transaction that waits for the payment-row lock can issue the subsequent reservation-total query with a fresh statement snapshot and observe the preceding committed reservation. If the implementation uses REPEATABLE READ or SERIALIZABLE, it must account for snapshot/serialization behavior and perform bounded, whole-transaction retries only for recognized serialization failures. Never retry a provider handoff as part of a database transaction retry.

The adapter must not treat a missing or RLS-invisible payment row as evidence that another tenant's payment exists. Tenant mismatch must not disclose cross-tenant data.

## 5. State-transition transaction

For approve, reject, cancel, begin-handoff marker, unknown-outcome marker, and trusted provider-result reconciliation:

1. Begin a tenant-bound transaction.
2. Read the refund aggregate by tenant and request ID.
3. Validate persisted tenant identity and expected aggregate version.
4. Apply the pure domain transition.
5. Update the request with `WHERE tenant_id = ... AND refund_request_id = ... AND version = expected_version`.
6. Require exactly one updated row.
7. Insert the matching audit event with previous version = expected version and resulting version = next version.
8. Commit; if the audit insert fails, the state update must roll back.

A zero-row compare-and-swap is a version conflict, not success. Terminal states must not be reopened by an untrusted caller.

## 6. Index and query considerations

Candidate indexes, subject to query-plan review:

- unique `(tenant_id, idempotency_key)`;
- reservation lookup `(tenant_id, invoice_id, original_payment_event_id, status)`;
- audit timeline `(tenant_id, refund_request_id, occurred_at)`.

The reservation aggregate must use explicit tenant, invoice, payment-event, and status predicates even when RLS is enabled. RLS is defense in depth, not a substitute for tenant predicates.

## 7. Failure handling

- Duplicate idempotency key + same fingerprint: return the original persisted request.
- Duplicate idempotency key + different fingerprint: return conflict; do not mutate the original.
- Payment not found in the tenant scope: return not found without revealing whether another tenant owns it.
- Payment not verified or currency/payment linkage mismatch: fail closed.
- Refund limit exceeded: do not insert request or audit.
- CAS conflict: return version conflict and do not append audit.
- Audit failure: roll back the state mutation/request creation.
- Ambiguous provider outcome: preserve `unknown_outcome` reservation and require trusted reconciliation.
- Database deadlock/serialization failure: bounded transaction-level retry only where safe; no external side effects inside the retried transaction.

## 8. Verification required before adapter approval

A PostgreSQL implementation must pass integration tests proving:

- two concurrent distinct partial refunds cannot reserve more than the original payment;
- concurrent identical idempotency requests create one request and one audit event;
- same idempotency key with changed payload is rejected;
- a reservation in `unknown_outcome` still consumes available refund capacity;
- rejected, failed, and cancelled requests release capacity only through valid version-fenced transitions;
- cross-tenant payment/request/audit reads and writes are denied under the actual application role and RLS;
- a failed audit insert rolls back the request or transition;
- a stale version cannot append audit or overwrite a newer request;
- transaction retry does not repeat provider or other external side effects.

The current fake-unit tests model serialized transactions only. They are useful domain-contract tests, not proof of PostgreSQL locking, RLS, isolation, or concurrent behavior.

## 9. Explicit non-authorization and open decisions

This design does not authorize:

- adding or executing a migration;
- creating tables, indexes, constraints, policies, triggers, roles, grants, or SECURITY DEFINER functions;
- selecting a payment/refund provider or storing provider credentials;
- initiating, retrying, or confirming a real refund;
- changing invoice or subscription financial state;
- refunding commission amounts or coupling refund records to the commission ledger;
- production activation, deployment, release, or customer onboarding.

Open decisions remain: legal refund eligibility and timelines, partial-refund policy, fees/tax/credit-note treatment, retention, finance authorization matrix, approval thresholds, and provider reconciliation contract. These require explicit product, finance, security, and Founder decisions.

**Decision state:** DRAFT — NOT APPROVED. Release HOLD.
