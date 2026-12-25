> **FUTURE-RELEASE ARCHITECTURE — NOT THE CURRENT RINOVYX V1 REVENUE MODEL (2026-12-20).** Current V1 is commission-only: no mandatory seller subscription or paid entitlement plan. The only approved V1 marketplace revenue is the flat 7% commission settled from the refundable buyer deposit after successful delivery. This hybrid subscription architecture is retained for possible later evaluation; it does not authorize subscriptions, prices, paid features, billing, checkout or production activation.

> **SUPERSEDED — historical reference only (2026-12-23).** This document describes the retired seller-paid commission / receivable / statement / settlement / suspension / dispute / adjustment model. It is not an active V1 product or implementation contract. The controlling model is the buyer-paid 7% platform deposit, recognized as RINOVYX revenue only after actual receipt is verified and `deposit_verified` is committed; the seller independently receives the remaining 93% directly from the buyer. Current finance operations are buyer-deposit verification and separately authorized platform-share refunds/revenue reversals. Do not revive the seller-remittance model from this historical document. See `docs/RINOVYX-V1-ENGINEERING-HANDOFF.md` and `docs/finance/RINOVYX-AUTOMATED-ACCOUNTING-AND-SETTLEMENT-DESIGN-001.md`.


# RINOVYX — Hybrid Revenue & Subscription Architecture

**Document ID:** RINOVYX-HYBRID-REVENUE-ARCH-001  
**Revision:** R0.2.0  
**Status:** FUTURE-RELEASE DESIGN — NOT PART OF V1 — NOT APPROVED FOR PUBLICATION OR ACTIVATION  
**Target branch:** `feature/rinovyx-hybrid-revenue-architecture`  
**Scope:** Subscription packaging, entitlement control, subscription billing boundaries, and coexistence with sales commission  
**Release status:** HOLD

## 1. Executive decision

RINOVYX is designed as a **hybrid monetization product** with two independent revenue streams:

1. **Subscription revenue:** recurring or otherwise time-bounded consideration for access to a selected service plan.
2. **Sales commission revenue:** a separately governed commercial obligation arising from eligible, attributable sales under a versioned store-specific commission agreement.

The streams may share a store identity and reporting surface, but must not share mutable balances, settlement state, payment evidence, or lifecycle authority.

Four plan identities are required:

- `basic` — معمولی
- `professional` — حرفه‌ای
- `pro` — پرو
- `business` — تجاری

The plan identities are established. Prices, billing intervals, included quotas, feature entitlements, taxes, trial rules, grace periods, renewal rules, cancellation semantics, and plan-to-commission discounts are **not established by this document**.

## 2. Architectural principles

1. **Separate commercial products:** subscription access and commission participation are different contractual products.
2. **Entitlements, not UI labels:** backend authorization derives from effective entitlements, never from a client-supplied plan name.
3. **Versioned commercial terms:** plan, price, entitlement, and commission terms are immutable versions once used by a customer or financial record.
4. **No retroactive repricing:** a plan or commission change cannot rewrite historical invoices, orders, assessments, or ledger entries.
5. **Verified payment only:** a client assertion or submitted receipt is not sufficient to activate a paid subscription.
6. **Idempotent financial ingestion:** duplicate payment/provider events cannot create duplicate subscription credits or commission settlements.
7. **Tenant isolation:** all store-specific subscriptions, invoices, entitlements, and commission agreements are tenant-scoped and protected by the established authorization/RLS boundary.
8. **Fail closed:** missing, expired, ambiguous, or unverified commercial configuration never grants paid entitlement or creates an inferred commission amount.
9. **Auditable administration:** every price, entitlement, subscription status, contract rate, override, and financial correction has actor, reason, timestamp, and before/after version references.
10. **No payment custody:** this architecture does not introduce a wallet, stored-value balance, payment initiation, or payout capability.

## 3. Bounded contexts and ownership

### 3.1 Plan Catalog

Owns the definitions of the four plan identities and immutable plan versions.

A plan version may contain:
- plan code and version;
- localized display name and description;
- publication state (`draft`, `published`, `retired`);
- references to a price version and entitlement-set version;
- effective-from/effective-until timestamps;
- publication actor and audit reference.

A published version is immutable. Corrections create a new version. Draft plans are not purchasable.

### 3.2 Pricing Catalog

Owns subscription prices independently of plan identity.

A price version must eventually define:
- amount using decimal-safe representation;
- ISO 4217 currency;
- billing interval and interval count;
- tax inclusion/exclusion treatment;
- effective dates;
- applicable market/region, if differentiated;
- rounding and invoice presentation rules.

No amount, currency, billing interval, or tax treatment is configured in R0.1.0. No production checkout may be enabled until these decisions are approved.

### 3.3 Entitlement Catalog

Maps a published plan version to explicit machine-enforceable capabilities and quotas.

An entitlement may represent:
- feature access;
- quantity/usage limit;
- seat/member limit;
- agent capability or execution allowance;
- reporting or data-retention capability.

Entitlement keys must be stable and documented. Unknown keys fail closed. Quotas require a defined unit, reset window, measurement source, and overage behavior. The catalog must not infer entitlements from plan rank.

### 3.4 Subscription Lifecycle

Owns the store's subscription contract and its lifecycle, including:
- selected plan and immutable plan version;
- selected price version;
- subscription status;
- billing period boundaries;
- renewal/cancellation instructions;
- invoice references;
- verified payment references;
- entitlement-effective interval.

The subscription service does not calculate sales commission and cannot post to the commission ledger.

### 3.5 Subscription Billing

Owns subscription invoices and subscription payment evidence. A payment confirmation must originate from a trusted, reconciled payment boundary. Manual upload or seller self-assertion is not verification.

Provider selection, credentials, payment initiation, automatic collection, refunds, and production payment operations are outside this design authorization.

### 3.6 Commission Contract & Settlement

Remains the existing independent commission domain:
- store-specific, versioned commission agreement;
- attribution and eligibility rules;
- commission assessment;
- commission ledger;
- dispute and adjustment lifecycle;
- settlement and suspension policy.

A commission agreement may optionally reference a negotiated commercial tier or volume schedule. This is not an entitlement and must not be derived automatically from the subscription plan.

## 4. Core domain relationships

```text
Store
 ├── Subscription (0..n historical; at most one effective current subscription by policy)
 │    ├── PlanVersion
 │    │    ├── PriceVersion
 │    │    └── EntitlementSetVersion
 │    ├── SubscriptionInvoice (0..n)
 │    └── SubscriptionPaymentEvidence (0..n)
 │
 ├── CommissionAgreement (0..n historical; versioned)
 │    ├── CommissionRateRuleVersion
 │    └── EffectivePeriod
 │
 └── Orders / Attribution
      └── CommissionAssessment
           └── CommissionLedger / Settlement
```

The exact cardinality and replacement semantics for overlapping subscriptions require a product decision. The implementation must prevent two simultaneously effective subscriptions from granting conflicting entitlements to the same store.

## 5. Subscription lifecycle

Proposed state vocabulary (final transition policy requires approval):

- `pending_payment`: checkout/activation has been requested; no paid entitlement is granted.
- `active`: a valid subscription period exists and trusted payment evidence has been accepted, or a separately approved non-payment entitlement applies.
- `past_due`: a renewal obligation is unpaid or unverified; grace behavior is not yet defined.
- `cancel_scheduled`: cancellation is scheduled for a future boundary; effective date and access behavior require approval.
- `cancelled`: subscription has ended by an authorized transition.
- `expired`: the paid/authorized term ended.
- `suspended`: access restriction applied under an explicit subscription policy; this is not the commission-debt suspension state.

No production transition may be inferred from an arbitrary HTTP request. State changes must be performed by an authorized domain operation and backed by an immutable event/audit record.

### 5.1 Activation invariant

A store may receive paid entitlements only when all of the following hold:
- selected plan version is published and purchasable;
- selected price version is valid for the applicable date and market;
- the subscription record is valid and tenant-owned;
- payment evidence is trusted, reconciled, and idempotently accepted, or an explicitly approved non-payment grant exists;
- the entitlement set is valid and effective.

A pending checkout, uploaded receipt, client callback, or UI state is not sufficient.

### 5.2 Expiry and restricted access

Subscription expiry must not erase or settle commission liabilities. Commission debt, disputes, historical invoices, orders, audit records, and settlement evidence remain available to authorized actors.

A future product policy should define a minimal recovery surface during subscription lapse (for example, account access, billing recovery, records export, and financial history). The exact paid-feature restrictions and grace period are open decisions.

## 6. Commission independence

The following invariants are mandatory:

- Subscription invoices never enter the commission ledger.
- Commission assessments never become subscription invoices.
- Subscription payment never automatically offsets commission debt.
- Commission payment never renews a subscription.
- Subscription cancellation does not erase commission obligations already incurred.
- Commission suspension and subscription restriction are distinct states with distinct reasons, permissions, audit events, and recovery paths.
- Plan upgrade/downgrade does not automatically alter commission rates.
- Any preferential commission rate requires a separately approved, versioned commission agreement with explicit eligibility, effective dates, calculation basis, currency, and authorized approver.
- Every order/assessment uses the commission agreement version applicable under the approved effective-time policy; historical assessments remain immutable and corrections use the established adjustment mechanism.

## 7. Store onboarding sequence

1. Create a preliminary account/store registration record.
2. Verify identity and store ownership through the existing authenticated membership flow.
3. Present only published, purchasable plan versions.
4. Store the selected plan and price version as a pending subscription intent.
5. Create a subscription invoice/checkout intent through an approved billing boundary.
6. Receive and reconcile trusted payment confirmation.
7. Atomically activate the subscription and effective entitlement snapshot.
8. Complete store operational onboarding and expose the entitled workspace.

The account-registration shell may exist before payment. The paid operational workspace must not be activated before the activation invariant is satisfied. The product must make this distinction explicit in UX and API behavior.

## 8. Data and audit model (logical; not a migration)

Proposed records:
- `plan_catalog` / `plan_versions`
- `price_versions`
- `entitlement_sets` / `entitlement_items`
- `store_subscriptions`
- `subscription_invoices`
- `subscription_payment_events`
- `subscription_audit_events`

Every store-owned record carries `store_id`. Global catalog rows are platform-owned and not writable by tenant roles.

Financial amounts use decimal-safe storage and explicit currency. Timestamps are database-owned, timezone-aware instants. Provider event identifiers and idempotency keys are unique within their documented namespace. Raw payment credentials, card data, and unnecessary provider payloads must not be stored.

A future schema must define:
- tenant RLS and platform-only catalog administration;
- immutable published versions;
- append-only audit/payment evidence;
- uniqueness for active/effective subscriptions;
- idempotent payment event ingestion;
- atomic entitlement activation;
- safe deletion/retention and legal hold behavior.

## 9. Authorization boundaries

| Actor | Allowed responsibility | Explicitly not allowed |
|---|---|---|
| Store owner | View plans, request a plan, view own subscription/invoices, request cancellation | Publish plans/prices, alter payment evidence, alter commission agreement |
| Store staff | View entitlements and subscription state as permitted by role | Change subscription contract or commercial terms |
| Platform catalog administrator | Draft and publish plan/price/entitlement versions under dual-control policy | Alter historical subscription invoices/payments |
| Billing integration principal | Submit authenticated payment events through narrow idempotent boundary | Direct table DML or commission ledger writes |
| Finance operator | Reconcile subscription payments under separately provisioned permissions | Edit plan catalog or tenant entitlements directly |
| Commission finance operator | Operate commission verification/settlement within existing controls | Renew or cancel subscriptions |

Actual role names, dual-control thresholds, and provisioning require security review and Founder approval.

## 10. API contract direction (not yet enabled)

Proposed tenant-facing operations:
- `GET /store/plans` — published plans only.
- `GET /store/subscription` — current subscription and effective entitlements.
- `POST /store/subscription-intents` — request a plan; creates pending intent only.
- `GET /store/subscription/invoices` — own invoices.
- `POST /store/subscription/cancellation-requests` — request only; final semantics depend on approved policy.

Proposed platform/internal operations:
- plan/price/entitlement draft and publish operations;
- trusted payment event ingestion;
- reconciliation and exception handling;
- audited subscription correction operations.

No endpoint is authorized for production exposure by this document.

## 11. Failure, concurrency, and consistency

- Plan publication and subscription activation use immutable version references.
- Duplicate payment events return the original outcome and do not duplicate invoices, payment evidence, or entitlements.
- Payment event processing and subscription activation are atomic or use a durable outbox with idempotent completion.
- Concurrent plan-change requests are serialized per store subscription.
- Entitlement evaluation uses a stable effective-time snapshot and fails closed on missing catalog references.
- Provider timeout/unknown outcome is not treated as payment failure or success; reconciliation is required.
- Subscription billing retries are independent from commission settlement retries.
- No worker, scheduler, provider, or automated collection is activated by this design.

## 12. Reporting and revenue recognition boundaries

Product reporting must show separately:
- subscription billed amount;
- subscription payment-confirmed amount;
- commission assessed amount;
- commission paid/settled amount;
- disputed, adjusted, overdue, and outstanding amounts.

These are operational metrics, not a declaration of accounting revenue recognition. Tax, invoicing, refunds, credit notes, and statutory accounting treatment require jurisdiction-specific review before launch.

## 13. Rollout plan

**Phase 0 — Contract and domain foundation**
- Approve plan names and packaging principles.
- Define plan/price/entitlement version contracts.
- Define subscription lifecycle and restriction/recovery behavior.
- Preserve commission independence.
- No migration, payment provider, or production endpoint.

**Phase 1 — Non-financial catalog foundation**
- Implement typed plan identifiers and draft catalog.
- Implement validation that prevents unconfigured/draft plans from being sold.
- Add unit tests for plan identity and fail-closed publication checks.
- No prices, live entitlements, or persistence.

**Phase 2 — Persistence and entitlement resolution**
- After approval, design tenant-safe schema, RLS, versioning, and immutable audit.
- Implement entitlement resolution and authenticated read APIs.
- Add PostgreSQL integration and cross-tenant tests.

**Phase 3 — Subscription lifecycle**
- After pricing, period, cancellation, and payment policies are approved, implement subscription state transitions, invoices, and reconciliation.
- Keep payment provider and finance roles disabled until separately authorized.

**Phase 4 — Controlled commercial activation**
- Staging rehearsal, independent security/financial audit, support and recovery tests.
- Separate Founder authorization for provider provisioning, real payment operations, customer onboarding, and release.

## 14. Decisions still required

The following must remain unresolved until explicitly decided:
1. Price and currency for each plan.
2. Billing interval and whether monthly/annual options exist.
3. Tax-inclusive/exclusive presentation and invoice requirements.
4. Feature matrix and exact quotas for each plan.
5. Trial, discount, coupon, and introductory offer rules.
6. Grace period, failed renewal handling, cancellation timing, and refund policy.
7. Whether multiple stores can share one subscription or one store can hold multiple subscriptions.
8. Whether commission rates are identical by default and the exact eligibility for negotiated rates.
9. Commission basis, exclusions, refunds/returns, and attribution dispute rules.
10. Applicable legal entity, jurisdiction, consumer/business terms, privacy and retention requirements.

## 15. Explicit non-authorization

This document does not authorize:
- schema changes or migration creation/execution;
- database role, grant, owner, SECURITY DEFINER, or RLS changes;
- payment provider connection, credential creation, checkout, collection, refund, payout, or financial operation;
- production subscription/commission rates, prices, taxes, or contractual terms;
- worker/scheduler activation;
- production deployment, release, or customer onboarding.

**Current decision state:** Architecture DRAFT. Plan identities recorded. Commercial configuration unresolved. Release HOLD.


## 16. Entitlement matrix and runtime guard (R0.1.0 extension)

The proposed tier packaging is maintained separately in
`docs/product/RINOVYX-PLAN-ENTITLEMENT-MATRIX-001.md`. It uses only capabilities
identified in the current product roadmap and clearly distinguishes roadmap
candidates from implemented/release-ready features.

The first code foundation is:
- `src/subscriptions/plan-catalog.ts`: stable four-plan identifiers and
  fail-closed publication/purchase guard;
- `src/subscriptions/entitlements.ts`: server-side feature entitlement
  evaluation against a trusted, tenant-scoped, time-bounded snapshot;
- `test/subscriptions/plan-catalog.test.ts` and
  `test/subscriptions/entitlements.test.ts`: unit-level denial and validity
  coverage.

Runtime invariants:
1. A plan code or UI label alone never grants access.
2. A missing subscription, inactive subscription, missing entitlement-set
   version, malformed effective window, unknown feature, or absent feature
   grant is denied.
3. The entitlement snapshot must be loaded by the server for the authenticated
   store; never accept it from client input.
4. The current catalog contains no published plan, price, quota, or feature
   assignment. The guard is a foundation, not live subscription activation.
5. These pure functions are not yet wired into production API authorization.
   Integration requires an approved persistence model, RLS, authenticated
   repository, and route-by-route authorization tests.

The matrix is a proposed packaging decision, not an approved promise of
availability. Product implementation status must be verified independently
before any tier includes a feature in a customer-facing offer.


## 17. Subscription lifecycle domain foundation (R0.1.1)

The pure lifecycle transition module is implemented in
`src/subscriptions/subscription-lifecycle.ts`. It deliberately does not
persist records, verify external payments, issue invoices, or activate
entitlements by itself.

Supported state vocabulary:
- `pending_payment`
- `active`
- `past_due`
- `cancel_scheduled`
- `cancelled`
- `expired`
- `suspended`

Implemented transition safeguards:
1. Initial activation requires payment evidence marked as originating from
   the trusted billing boundary; client callbacks and seller assertions are
   not payment verification.
2. Renewal cannot shorten the existing paid-through period.
3. Expiry cannot occur before the recorded paid-through timestamp.
4. Scheduled cancellation preserves the already-paid period boundary.
5. Terminal `cancelled` and `expired` states cannot be silently reactivated.
6. Every transition requires the expected aggregate version and increments
   that version, providing an optimistic-concurrency contract for persistence.
7. The returned state is immutable; persistence must atomically store it with
   an append-only audit event.

Important integration boundary:
- The TypeScript payment-evidence shape is not cryptographic proof and is not
  an authorization boundary. Only an internal adapter that has independently
  authenticated and reconciled provider evidence may construct it.
- The database layer must enforce unique provider event/idempotency keys,
  expected-version compare-and-swap, tenant ownership, and atomic audit
  persistence. None of those guarantees is supplied by this pure module.
- The current lifecycle is not connected to API routes, database tables,
  payment providers, schedulers, or entitlement activation.
- Grace periods, refunds, proration, plan changes, trial periods, and
  post-cancellation read-only access remain product decisions.

Tests are specified in
`test/subscriptions/subscription-lifecycle.test.ts`. They cover verified
activation, invalid evidence, stale versions, paid-period preservation,
cancellation scheduling, expiry boundaries, and suspension separation.

**Implementation state:** domain transition foundation only; no persistence
or live billing. Release remains HOLD.


## Subscription lifecycle correction — cancellation intent preservation (R0.1.2)

A lifecycle review identified that transitioning a subscription from
`cancel_scheduled` to `past_due` previously cleared
`cancelAtPeriodEnd`. That silently discarded a previously recorded customer
cancellation intent when renewal payment became overdue.

The transition now changes the payment state to `past_due` while preserving
the independent `cancelAtPeriodEnd` flag. The paid-through boundary remains
unchanged, and the existing expiry transition remains responsible for ending
access at or after that boundary. A regression test covers this sequence.

This correction does not decide cancellation fees, refunds, grace periods,
or whether a later verified payment should reinstate a cancelled plan; those
remain explicit product/legal decisions.


## 17. Refund, reversal, and chargeback boundary (R0.1.4)

The subscription payment processor accepts only `payment_succeeded` as
positive invoice-payment evidence. Authenticated `payment_reversed` and
`payment_refunded` events are now persisted as `review_required` and returned
for manual financial review before invoice or subscription reads/writes.
Unauthenticated reversal/refund events are rejected. Neither path reverses an
invoice, alters a subscription period, creates a commission adjustment, or
posts a financial correction.

The payment-event schema reserves event types and states for reversal/refund
observations, but a complete lifecycle is not implemented. Before production
billing, a separately reviewed workflow must define:
- provider-event authenticity, ordering, idempotency, and linkage to the
  original successful payment;
- partial versus full refunds, reversals, chargebacks, and dispute outcomes;
- immutable refund/reversal evidence and invoice correction/credit-note rules;
- whether and when entitlement is suspended, retained, or prorated;
- reconciliation of provider state against the subscription invoice without
  rewriting historical payment evidence;
- separation from commission ledger adjustments and settlement obligations.

Until those rules and a dedicated application/persistence workflow are
approved and tested, authenticated reversal/refund events remain quarantined
in `review_required` for review by the trusted provider boundary. They must never be routed through the
successful-payment activation path or silently treated as completed refunds.

**Implementation state:** refund/reversal/chargeback processing is NOT
IMPLEMENTED. Provider integration and production financial operations remain
disabled. Release HOLD.


## 18. Subscription refund-request workflow (R0.1.5)

A refund request is a distinct, tenant-scoped workflow linked to the original
subscription invoice and successful payment event. It is not a payment event,
invoice mutation, subscription transition, or commission-ledger adjustment.

The pure domain foundation in
`src/subscriptions/subscription-refund-workflow.ts` defines these states:
`requested`, `approved`, `rejected`, `handoff_started`,
`unknown_outcome`, `succeeded`, `failed`, and `cancelled`.
Transitions are version-fenced. Provider results are accepted only after a
trusted internal provider boundary supplies the evidence; the TypeScript
source marker is not cryptographic verification.

The tenant-scoped persistence contract is defined in
`src/subscriptions/subscription-refund-repository.ts`. The request-creation
application service in `src/subscriptions/subscription-refund-service.ts`
uses it to validate original verified payment linkage, idempotency, and
cumulative reservations before creating a version-zero request and initial
audit record. The detailed transaction sequence is in
`RINOVYX-SUBSCRIPTION-PERSISTENCE-DESIGN-001.md`.

Safety boundaries:
- Approval records an internal decision only. It does not contact a provider.
- `handoff_started` is a workflow marker, not proof that a provider received
  or completed the request. A timeout or ambiguous response must become
  `unknown_outcome`; do not retry blindly.
- A later trusted reconciliation may resolve `unknown_outcome` to
  `succeeded` or `failed`.
- Provider result amount and currency must exactly match the refund request.
  The request amount cannot exceed the original payment amount.
- Concurrent and cumulative partial refunds require the tenant-scoped
  original-payment lock and reservation accounting specified in the
  subscription persistence design; the pure domain check alone is
  insufficient.
- Successful refund evidence must be append-only and linked to the original
  payment and invoice. Do not rewrite the original successful payment event.
- No automatic invoice credit note, entitlement revocation/proration,
  commission adjustment, settlement change, or customer-facing promise is
  implemented by this domain module. Each requires separate policy and
  persistence design approval.

**Implementation state:** pure refund-request transitions, unit tests,
tenant-scoped persistence port, request-creation service, and fake-unit tests
exist. No PostgreSQL adapter, schema, migration, approval policy, provider
handoff, API route, worker, or real financial operation exists. Release HOLD.


## 19. Founder-approved pricing design baseline (R0.2.0)

The Founder approved the proposed four-plan monthly price anchors for architecture and product-design use only:

| Plan | Monthly design price |
|---|---:|
| Basic | 299,000 toman |
| Professional | 699,000 toman |
| Pro | 1,490,000 toman |
| Business | From 3,900,000 toman; contract-based |

The approved-for-design billing discount schedule is monthly 0%, quarterly 5%, semiannual 10%, and annual 15%. The detailed calculations, preliminary quota envelope, AI credit semantics, unit-economics targets, and cost-validation requirements are specified in `docs/product/RINOVYX-PRICING-AND-QUOTA-POLICY-001.md`.

### 19.1 Economic design guardrails

- Direct AI-provider cost target: <= 8% of net subscription revenue after discounts.
- Total variable service-cost target: <= 25% of net subscription revenue.
- Contribution-margin target: >= 75% before fixed overhead, tax, marketing, and general operating costs.
- AI usage is metered through normalized credits; no unlimited AI promise or unapproved automatic overage.
- Preliminary store, seat, product, customer/lead, and AI-credit quotas are planning assumptions only and require pilot/provider cost validation.

These are internal targets, not audited actual margins or verified unit economics.

### 19.2 Decisions resolved for design

1. Four monthly price anchors are approved as the design baseline.
2. The proposed monthly/quarterly/semiannual/annual discount schedule is approved for design baseline.
3. Subscription revenue remains separate from commission revenue and settlement.
4. Plan labels and price values do not themselves grant runtime access.

### 19.3 Decisions still open

- Provider selection, model mix, actual AI cost coefficients, and infrastructure cost baseline.
- Final customer-facing quota commitments and usage-metering coefficients.
- Trial eligibility and abuse controls.
- Proration, failed-renewal retry schedule, grace period, cancellation timing, and refund/chargeback policy.
- Tax, invoice, legal seller, jurisdiction, and consumer/business terms.
- Business capacity, service commitments, and exact feature readiness.
- Publication, purchasability, and production activation.

This addendum supersedes earlier statements in this architecture that all plan prices and billing-period options remain undecided, solely for the design-baseline decisions above.

**Founder authorization boundary:** the decision does not authorize public price display, plan publication, checkout, payment collection, provider connection, financial operations, migrations, database permission changes, workers, deployment, release, or customer onboarding. Release remains HOLD.



## Integrated financial architecture and Founder pricing reconciliation (R0.2.0)

The Founder-approved design baseline is recorded in RINOVYX-PRICING-AND-QUOTA-POLICY-001: Basic 299,000 toman/month; Professional 699,000; Pro 1,490,000; Business from 3,900,000, contract-based. Proposed billing discounts are monthly 0%, quarterly 5%, semiannual 10%, annual 15%. These are not published prices or purchasable plan configurations.

This decision supersedes earlier statements in this architecture that all prices and billing intervals remain undecided, solely for the design anchors and discount schedule. It does not resolve tax, invoice/legal treatment, final quotas, trial eligibility, proration, grace periods, retry schedule, refunds, chargebacks, provider/model costs or customer-facing commitments.

The detailed financial architecture is decomposed into:
- FIN-001 Financial Domain Architecture;
- FIN-002 Subscription Billing Architecture;
- FIN-003 AI Usage & Quota Architecture;
- FIN-004 AI Cost & Reconciliation;
- FIN-005 Commission Billing Integration;
- FIN-006 Invoice & Payment Architecture;
- FIN-007 Financial Ledger & Audit;
- FIN-008 Financial Failure & Recovery;
- FIN-009 Financial Security & Tenant Isolation;
- FIN-010 Financial Acceptance & Verification.

All FIN documents are DRAFT — DESIGN ONLY. Subscription, AI usage and commission remain separate ledgers and authorization domains. No implementation, schema/migration, database permission/RLS, provider connection, payment operation, worker activation, production enforcement, deployment, release or onboarding is authorized.

The current authenticated router evidence inspected at commit fca126429bbd0cd526769e753a2cf600c10478fc did not show a Subscription Router in the authenticated route composition. This evidence must not be represented as proof of live subscription billing. Fresh repository verification is required before any later implementation claim.
