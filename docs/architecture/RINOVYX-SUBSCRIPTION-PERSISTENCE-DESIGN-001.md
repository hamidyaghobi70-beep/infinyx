# RINOVYX — Subscription Persistence & Tenant Isolation Design

**Document ID:** RINOVYX-SUBSCRIPTION-PERSISTENCE-DESIGN-001  
**Revision:** R0.1.0  
**Status:** DRAFT — NOT APPROVED  
**Parent:** RINOVYX-HYBRID-REVENUE-ARCH-001  
**Target branch:** feature/rinovyx-hybrid-revenue-architecture  
**Release:** HOLD

## 1. Purpose and authorization boundary

This document specifies a database design for subscription catalog versions,
store subscriptions, subscription invoices, payment evidence, and immutable
audit. It is a design artifact only. It does not create or execute a migration,
grant database privileges, connect a payment provider, or enable billing.

The existing commission domain remains separate. Subscription billing must
not write to, offset, or mutate the commission ledger or commission settlement
records.

## 2. Persistence boundaries

### 2.1 Platform-owned catalog

Proposed platform-owned relations:

- `rinovyx_plan_versions`: immutable version of Basic, Professional, Pro,
  or Business plan identity and publication state.
- `rinovyx_price_versions`: immutable price, currency, billing interval,
  tax treatment, market, and effective window.
- `rinovyx_entitlement_set_versions`: immutable named entitlement-set
  version associated with a plan version.
- `rinovyx_entitlement_definitions`: registry of known feature and quota
  keys, units, and validation metadata.
- `rinovyx_entitlement_grants`: immutable feature/quota values attached to
  one entitlement-set version.

Catalog rows are not tenant-writable. Draft and retired versions are never
returned by the public plan-list query as purchasable offers. A published
version is never edited in place; correction creates a new version.

### 2.2 Tenant-owned subscription relations

Proposed tenant-owned relations:

- `rinovyx_subscriptions`: subscription aggregate and current lifecycle
  projection. Every row has `tenant_id`, a stable subscription ID, plan
  version, price version, status, period boundaries, aggregate version, and
  timestamps.
- `rinovyx_subscription_invoices`: immutable invoice identity and frozen
  commercial snapshot, amount, currency, tax breakdown, and due date.
- `rinovyx_subscription_payment_events`: append-only normalized payment
  provider/reconciliation events with provider event ID, idempotency key,
  canonical immutable-payload fingerprint, event type, verification state,
  amount, currency code and minor-unit exponent, provider occurrence time,
  receipt time, and verification time. The fingerprint detects provider-event
  identity reuse with a different normalized payload; it never replaces
  provider signature/authenticity verification.
- `rinovyx_subscription_audit_events`: append-only actor/action/reason,
  correlation ID, previous and resulting aggregate versions, and immutable
  references to commercial versions.

A subscription invoice must freeze the plan version, price version, currency,
amount, tax calculation version, and billing period used when it was issued.
Later catalog changes must not rewrite it.

## 3. Keys and referential integrity

- Tenant-owned primary and foreign keys use composite tenant scoping wherever
  a record references another tenant-owned record.
- A subscription references exact immutable plan and price version IDs.
- The plan version must reference the exact entitlement-set version that
  will be effective for the subscription period.
- Invoice-to-subscription and payment-event-to-invoice references are
  tenant-scoped and use restrictive deletion semantics.
- Financial and audit evidence is not cascade-deleted when a store account
  is removed. Retention/anonymization policy requires legal approval.
- Provider event IDs are unique within provider/account namespace; internal
  idempotency keys are unique within their documented tenant and operation
  scope.
- Monetary values use integer minor units with explicit ISO currency and
  exponent, consistent with the existing product and commission model.
  Floating-point monetary storage is prohibited.

## 4. Tenant isolation and database security

Every tenant-owned relation must:

1. Enable and FORCE row-level security.
2. Use the established transaction-scoped tenant context
   `app.tenant_id` and match the repository's existing tenant RLS convention.
3. Include explicit tenant predicates in repository SQL in addition to RLS.
4. Use composite foreign keys so a record cannot reference another tenant's
   subscription, invoice, or payment event.
5. Revoke broad PUBLIC access and grant only the minimum operation required
   by the approved application principal.
6. Preserve append-only behavior for invoices, payment evidence, and audit.
7. Be tested under the actual effective database role, including negative
   cross-tenant SELECT/INSERT/UPDATE/DELETE cases.

Global catalog relations must have a separate platform administration boundary.
Tenant application roles must not publish or mutate global catalog versions.

No role names, grants, function owners, SECURITY DEFINER routines, or RLS
policy changes are authorized by this design.

## 5. Concurrency and lifecycle persistence

The application transition function in
`src/subscriptions/subscription-lifecycle.ts` uses an expected aggregate
version. The database adapter must enforce the same rule atomically:

- update only where `subscription_id`, `tenant_id`, and expected `version`
  all match;
- increment version exactly once;
- insert the corresponding audit event in the same transaction;
- reject a zero-row compare-and-swap as a version conflict;
- never grant entitlement if the transaction or audit insert fails.

Per-store subscription operations must be serialized or protected by a
database constraint that prevents conflicting simultaneously effective
subscriptions. The final cardinality policy (one subscription per store,
or multiple products/workspaces) remains a product decision.

A renewal payment event, invoice reconciliation, subscription period update,
and audit record must commit atomically, or be processed through a durable,
idempotent outbox with a separately reviewed atomic completion boundary.

## 6. Payment evidence boundary

The payment event table is not a payment gateway and does not prove payment
merely because a row was inserted.

A trusted billing adapter must authenticate the provider event, validate
signature/authenticity, merchant account, amount, currency, invoice reference,
event freshness, and duplicate status before creating a verified domain
evidence object. Reconciliation must handle delayed, duplicated, reversed,
refunded, and unknown-outcome events.

Client redirects, browser callbacks, uploaded receipts, and seller assertions
must never directly activate a subscription.

Provider selection, credentials, checkout, collection, refund, chargeback,
and production payment operations remain unapproved and disabled.

## 7. Entitlement activation

Entitlement resolution must load a trusted server-side snapshot using the
authenticated principal's verified tenant ID. The snapshot's tenant ID must
match that authenticated tenant before any feature is granted.

The effective entitlement is derived from:
- active subscription state;
- exact plan version;
- exact entitlement-set version;
- trusted payment status or separately approved non-payment grant;
- effective start/end boundaries;
- any separately approved suspension/restriction state.

A plan code, JWT claim supplied without a trusted issuer contract, request
body, local storage value, or client-supplied feature array is never sufficient.

Entitlement activation must occur only after the subscription/payment
transaction commits. Cache invalidation must be bounded and driven by durable
subscription version changes.

## 8. Subscription and commission separation

Subscription invoice, payment event, and subscription audit relations must
not be reused as commission financial records.

The following are forbidden:
- writing subscription invoice amounts to the commission ledger;
- using commission payments to renew subscriptions;
- using subscription payments to offset commission balances automatically;
- deleting commission debt on subscription cancellation;
- deriving commission rate from plan rank without a separate versioned
  Commission Agreement.

A store can have an active subscription and an outstanding commission
obligation at the same time. Each domain keeps its own lifecycle and recovery
policy.

## 9. Index and operational design

Candidate indexes (to be finalized against query plans):

- subscriptions by `(tenant_id, status, current_period_end)`;
- one-effective-subscription uniqueness constraint after cardinality policy
  is decided;
- invoices by `(tenant_id, subscription_id, issued_at DESC)`;
- payment events by provider namespace/event ID and by
  `(tenant_id, invoice_id, received_at DESC)`;
- audit events by `(tenant_id, subscription_id, occurred_at DESC)`;
- catalog publication lookup by plan code, publication state, and effective
  interval.

No index should replace explicit tenant scoping or RLS.

## 10. Required test plan before any migration

- Cross-tenant read/write denial for every tenant-owned relation.
- Composite FK prevents cross-tenant references.
- Tenant application role cannot publish global catalog versions.
- Draft/unpublished plan cannot be purchased.
- Invoice snapshot remains unchanged after a new catalog version is published.
- Duplicate provider event and idempotency key do not duplicate payment or
  activation.
- Invalid provider signature, amount, currency, invoice, or event state fails
  closed.
- Failed audit insert rolls back subscription state transition.
- Concurrent transitions with the same expected version yield exactly one
  winner.
- Concurrent subscription creation cannot grant overlapping effective
  subscriptions contrary to the final cardinality policy.
- Subscription cancellation/expiry preserves invoices, payment evidence,
  commission obligations, and audit history.
- Entitlement cache is invalidated on committed subscription version change.

## 11. Open decisions

The schema must not be implemented until the following are decided:

1. One current subscription per store or multiple subscriptions per workspace.
2. Monthly, annual, or other billing intervals.
3. Currency, tax, invoicing, and applicable legal entity.
4. Proration and timing rules for upgrade/downgrade.
5. Trial, grace period, failed renewal, cancellation, and refund behavior.
6. Recovery/read-only access after expiry or non-payment.
7. Retention, deletion, legal hold, and financial record access policy.
8. Approved payment verification and reconciliation provider boundary.
9. Whether business accounts need contract-specific billing or purchase orders.

## 12. Implementation status

- Pure plan catalog and purchase guard: implemented on the feature branch.
- Pure entitlement evaluation: implemented; tenant identity binding added.
- Pure lifecycle transition foundation: implemented.
- Subscription PostgreSQL unit-of-work adapter: code added, dormant; fake-client tests added but not executed/verified against PostgreSQL.\n- Subscription payment PostgreSQL unit-of-work adapter: code added, dormant; fake-client tests added but not executed/verified against PostgreSQL. It uses a canonical SHA-256 fingerprint to detect provider-event identity reuse with changed normalized payload, and writes invoice paid_at inside the same tenant transaction.
- Persistence schema: design only.
- Database schema: design only; proposed DDL is maintained separately as a non-migration review artifact.
- Database migration: not created.
- RLS/roles/grants: unchanged.
- Billing provider: not connected.
- Subscription API: not enabled.
- Production purchase/activation: disabled.
- Release: HOLD.

**Decision state:** DRAFT — NOT APPROVED.


## 13. Application persistence port implementation (R0.1.1)

The following application-boundary files are now present:

- `src/subscriptions/subscription-repository.ts`: tenant-scoped unit-of-work
  and transaction port, aggregate read, pending creation contract, atomic
  compare-and-swap plus audit contract, and explicit tenant-scope assertion.
- `src/subscriptions/subscription-service.ts`: orchestrates the pure lifecycle
  transition inside the tenant-scoped unit of work and requests the aggregate
  update plus audit append as one atomic repository operation.
- `test/subscriptions/subscription-service.test.ts`: covers successful
  orchestration, missing aggregate, stale version, tenant mismatch, and
  lifecycle rejection without persistence.

The repository port is implemented and a dormant PostgreSQL unit-of-work
adapter now exists at `src/subscriptions/postgres-subscription-unit-of-work.ts`.
The adapter delegates authenticated membership validation and transaction-local
tenant context to the existing `withTenantTransaction` boundary. Its SQL uses
explicit tenant predicates and compare-and-swap version fencing; aggregate and
audit writes share one transaction.

The adapter has focused fake-client tests, but those tests have not been
executed in this work session and do not constitute PostgreSQL integration
evidence. The proposed tables do not yet exist. The adapter is not wired to an
API route and must not be treated as production persistence.

No migration, database role, grant, RLS policy, API route, scheduler, provider,
or production billing operation was changed or enabled.

**Implementation state:** application service, repository contract, dormant
PostgreSQL adapter, and fake-client test source are present; real database
schema and integration verification remain pending. Release remains HOLD.


### Identity model clarification

Repository inspection confirms that the current application models each
store workspace as a `tenants` row: store profile routes read and update
`tenants.id`, and products are keyed by `tenant_id`. There is no separately
modeled store entity or independently authenticated store ID in the current
membership context.

Accordingly, the subscription application service treats the authenticated
tenant ID as the canonical store-workspace ID and rejects a persisted
subscription whose `store_id` differs from it. The proposed persistence
schema retains the explicit `store_id` field as a consistency assertion,
not as a second identity source. A future separate store entity would require
an explicit, verified membership-to-store mapping and a reviewed schema
change before this contract changes.


## 14. PostgreSQL adapter implementation (R0.1.3)

A dormant adapter implementation has been added at
`src/subscriptions/postgres-subscription-unit-of-work.ts`.

It is bound to a verified `AuthenticatedPrincipal` and a server-resolved
tenant ID, then delegates transaction creation, membership validation,
transaction-local `app.tenant_id`, commit, rollback, and connection release
to the existing `withTenantTransaction` boundary. The adapter additionally
rejects tenant IDs that differ from its bound tenant and includes explicit
tenant predicates in subscription SQL.

Aggregate compare-and-swap is performed with a tenant + subscription + version
predicate. The audit append is issued on the same tenant transaction after the
aggregate write; an audit insert error must therefore abort the transaction.
The adapter also distinguishes a missing aggregate from a version conflict
when the conditional update returns no row.

A focused test file,
`test/subscriptions/postgres-subscription-unit-of-work.test.ts`, covers
transaction-bound tenant context, tenant mismatch rejection, store ownership
mismatch, and rollback when audit insertion fails.

**Important limitation:** the proposed subscription relations do not yet
exist in the database. This adapter is not connected to any API route and has
not been verified against PostgreSQL, the real application database role, or
real RLS policies. The tests currently exercise the adapter through a fake
PostgreSQL client; they are not PostgreSQL integration evidence.

No migration, database grant, role, RLS policy, provider, API route, or
production billing flow was created or enabled. The adapter remains dormant
until the schema and commercial decisions are approved and a separately
authorized migration plus real-role integration test is completed.

**Implementation state:** adapter code and focused fake-client tests added;
database schema and real PostgreSQL verification remain pending. Release HOLD.

## 15. Pure invoice payment reconciliation foundation (R0.1.2)

A provider-neutral domain module now exists at
`src/subscriptions/subscription-payment-reconciliation.ts`. It accepts a
normalized event only after a trusted adapter has authenticated the provider
event and merchant account. It matches the event against the exact tenant-owned
issued invoice snapshot and rejects cross-tenant references, unsuccessful or
reversed/refunded events, amount mismatches, currency/exponent mismatches,
invalid invoice states, and invalid timestamps.

Only an exact successful match produces a
`VerifiedSubscriptionPaymentEvidence` value for the existing lifecycle
transition boundary. The paid-through date is taken from the frozen invoice
period, not from a client or provider-supplied extension. An already-paid
invoice is reported as already paid and does not produce fresh activation
evidence.

This module is pure domain logic. It does not verify cryptographic signatures,
authenticate a merchant account, persist provider events, enforce database
uniqueness, or activate a subscription. Provider/account/event uniqueness and
idempotency must be enforced transactionally by the future persistence
adapter. The module is not exposed through an API route.

Focused tests cover exact-match success, tenant mismatch, unsuccessful and
reversed/refunded events, amount/currency mismatch, already-paid and
non-payable invoices, malformed monetary values, and timestamp ordering.
These tests must pass in CI before this work is considered verified.

No provider, webhook, checkout, payment credential, migration, database
role/grant/RLS change, subscription activation route, or production billing
operation was added or enabled. Release remains HOLD.

## 16. Atomic payment processing application boundary (R0.1.3)

A provider-neutral application service and persistence port now exist:

- `src/subscriptions/subscription-payment-processor.ts`
- `test/subscriptions/subscription-payment-processor.test.ts`

The processor requires an authenticated tenant and a normalized event from
the trusted provider boundary. It claims the provider event under its
(provider namespace, merchant account, provider event ID) identity before
reconciliation. The persistence adapter must implement this claim with a
database uniqueness constraint and immutable payload comparison.

Within one tenant-scoped transaction, the service:
1. Claims the provider event as `received`, or returns a duplicate/conflict
   without repeating financial side effects.
2. Loads the exact invoice named by the provider event and checks tenant,
   invoice identity, amount, currency, exponent, event type, authenticity, and
   timestamps.
3. Marks an exact payable invoice as paid and the payment event as verified.
4. Applies the subscription lifecycle transition and appends its audit event
   through an atomic compare-and-swap contract.
5. Rolls back and requests retry if the invoice state or subscription version
   changes concurrently.

A payment that is valid but cannot activate the current subscription state is
retained as verified payment evidence with the invoice paid, while activation
is blocked for reconciliation. A second distinct successful payment against
an already-paid invoice is surfaced for review rather than activating again.
An identical provider event is idempotently ignored; reuse of the same
provider identity with a different immutable payload is a conflict.

**Critical implementation boundary:** a concrete PostgreSQL payment
unit-of-work adapter now exists at
`src/subscriptions/postgres-subscription-payment-unit-of-work.ts`. It is
dormant, uses the existing authenticated tenant transaction boundary, and
has fake-client tests only. The proposed tables are not deployed; the adapter
is not mounted on an API route and cannot process real payments. The trusted
provider adapter must still verify signature/authenticity, merchant account,
and event freshness before this service is called.

Focused tests cover successful processing, duplicate delivery, identity
conflict, rejected amount, blocked activation with retained payment evidence,
and retry behavior on invoice/subscription concurrency conflicts. CI is the
required verification gate.

No migration, RLS policy, database role/grant, provider connection, webhook,
checkout, or production billing action was enabled. Release remains HOLD.


## Refund-request domain boundary (R0.1.5)

A pure state-transition module now exists at
`src/subscriptions/subscription-refund-workflow.ts`, with focused unit tests.
It models a refund request independently from payment-event ingestion:

- request and internal approval/rejection;
- cancellation before provider handoff;
- explicit handoff-start marker;
- `unknown_outcome` for ambiguous provider responses;
- later trusted provider reconciliation to succeeded/failed;
- optimistic version fencing and exact amount/currency matching.

This is domain logic only. There is no refund repository, PostgreSQL adapter,
refund table, API route, provider handoff, or worker. Before persistence work,
the design must settle request authorization/approval roles, cumulative and
concurrent partial-refund limits, provider idempotency keys, append-only refund
evidence, invoice credit-note semantics, entitlement treatment, and the
separate Commission ledger correction policy. A refund request must reference
the original payment event and invoice; it must never mutate or replace the
original successful payment evidence.

**Current status:** pure domain and unit-test foundation only; no financial
operation is enabled. Release HOLD.


## 19. Refund-request persistence contract (R0.1.6)

A provider-neutral persistence port is now defined at
`src/subscriptions/subscription-refund-repository.ts`. It is a contract only;
there is no PostgreSQL implementation, schema, route, or provider adapter.

### Transaction sequence

A future request-creation application service must perform the following in
one authenticated tenant transaction:

1. Validate the authenticated tenant and request identifiers before access.
2. Lock the original verified subscription payment row using the exact
   tenant, invoice, and payment-event identifiers. The lock must be held until
   commit/rollback and is the serialization point for all partial refunds
   against that payment.
3. Verify that the payment is verified and its invoice, tenant, provider
   namespace/account, amount, and currency match the request context.
4. Check the tenant-scoped idempotency key. An identical immutable request
   payload returns the existing request; reuse with a different payload is a
   conflict and must not create another request.
5. Under the same original-payment lock, calculate reserved refunds in minor
   units. Count `requested`, `approved`, `handoff_started`,
   `unknown_outcome`, and `succeeded`; do not count `rejected`,
   `failed`, or `cancelled`. Reject if existing reservations plus the new
   amount exceed the original verified payment amount.
6. Insert the request, idempotency identity, and initial append-only audit
   event atomically.

This conservative reservation rule prevents two concurrent partial-refund
requests from each passing a check against the same remaining balance. A
reservation is released only after a trusted terminal outcome of failed,
rejected, or cancelled; an ambiguous `unknown_outcome` continues to reserve
the amount until reconciled.

### Subsequent state changes

Every state transition must load the tenant-owned request, validate the
expected version, apply the pure transition function, compare-and-swap the
aggregate, and append the matching audit event in the same transaction.
Provider reconciliation must be idempotent and linked to the original
payment and request. A provider timeout is not a failure result; it remains
`unknown_outcome` and must not trigger an automatic second handoff.

### Persistence guarantees required of a future adapter

- Tenant predicates on every read and write, plus the existing authenticated
  tenant transaction context and RLS.
- Unique idempotency identity scoped to the tenant and immutable payload
  fingerprint comparison.
- Payment-row serialization for cumulative refund reservations.
- Exact integer minor-unit arithmetic; no floating-point currency math.
- Atomic request + audit + idempotency insertion.
- Version-fenced request updates with append-only audit in the same transaction.
- No mutation of the original successful payment event or invoice paid record.
- No direct writes to subscription entitlements or commission ledger.

### Explicitly unresolved policy

This port does not decide who may request, approve, reject, or reconcile a
refund; whether approval requires dual control; time limits; partial-refund
count limits; provider idempotency format; refund fees; invoice credit-note
or tax correction; subscription access/proration; or commission adjustments.
Those decisions require separate Founder/product/legal approval before a
provider-facing workflow is designed.

**Implementation state:** refund domain transitions and persistence port
exist. No refund application service, database adapter, SQL schema, migration,
API, worker, provider handoff, or real financial operation exists. Release
HOLD.


## 20. Refund request creation service (R0.1.7)

A provider-neutral application service now exists at
`src/subscriptions/subscription-refund-service.ts`. It uses the refund
persistence port and performs request creation within one tenant transaction.
It checks the authenticated tenant, idempotency fingerprint, original
verified payment linkage, exact currency, and cumulative reserved amount
using integer minor units.

The service checks idempotency before and after acquiring the original-payment
lock. The second check handles same-payment concurrency; the persistence
adapter must still enforce a unique tenant/idempotency constraint for requests
that race across different payment locks. The adapter's create operation must
compare the immutable fingerprint on uniqueness conflict.

The initial audit event uses `previousVersion = -1` and
`resultingVersion = 0` to represent creation of version zero. This convention
must be preserved consistently by the eventual schema and audit verifier.

The service returns explicit outcomes for created, identical replay,
idempotency conflict, missing original payment, payment mismatch, and
cumulative refund-limit exceeded. It does not approve a request, hand it to a
provider, or change any financial or entitlement record.

Focused fake-unit tests cover creation with initial audit, identical replay,
cumulative limit enforcement, unverified payment rejection, and cross-tenant
non-disclosure. These are application-contract tests, not database concurrency
or PostgreSQL RLS evidence.

**Implementation state:** pure state transitions, tenant-scoped persistence
port, refund-request creation service, and fake-unit tests exist. No PostgreSQL
adapter, schema, migration, API, approval policy, provider handoff, or actual
refund operation exists. Release HOLD.
