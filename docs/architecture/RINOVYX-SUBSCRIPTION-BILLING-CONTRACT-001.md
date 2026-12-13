# RINOVYX — Subscription Billing Contract
**ID:** RINOVYX-SUBSCRIPTION-BILLING-CONTRACT-001  
**Revision:** R0.1.0  
**Status:** DRAFT — TECHNICAL DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION  
**Related decisions:** DEC-FIN-05, DEC-FIN-06, DEC-FIN-07, DEC-FIN-08, DEC-FIN-10, DEC-SEC-01.  
**Related documents:** FIN-002, FIN-006, FIN-007, RINOVYX-FIN-CONTRACT-CLOSURE-001, RINOVYX-FIN-LEDGER-CONTRACT-001.

> Logical design only. This document does not authorize source changes, migrations, database role/grant/RLS changes, plan publication, checkout, provider connection, paid test, invoice issuance, payment collection, refund execution, worker activation, entitlement activation, publication, merge, release or deployment.

## 1. Purpose and current disposition

Define the target subscription lifecycle and billing contract for the four RINOVYX plans, while preserving the approved separation between Subscription, AI Usage/Cost and Commission.

The current branch contains subscription domain-code foundations (lifecycle transitions, plan publication guards, tenant-scoped application and payment/refund contracts). The catalog remains draft; required PostgreSQL tables/migrations, API wiring, invoice issuance, provider trust boundary, refund execution and scheduled workers are not established by the reviewed evidence.

**Disposition:** design contract drafted; operational subscription billing is NOT IMPLEMENTED / NOT PROVEN and NOT READY for customer billing.

## 2. Commercial offer snapshot

Founder-approved design anchors (not published or purchasable):
- Basic: 299,000 toman/month.
- Professional: 699,000 toman/month.
- Pro: 1,490,000 toman/month.
- Business: from 3,900,000 toman/month, contract-based.
- Prepayment discount: monthly 0%; quarterly 5%; semiannual 10%; annual 15%.

Every purchasable offer must be a separately approved and published immutable version. A plan name is not a price identity. The offer snapshot includes plan ID/version, price ID/version, period, discount policy version, entitlement set version, currency, IRR integer amount, toman display amount, conversion rule version, effective interval, tax presentation and legal supplier identity once reviewed.

No plan is active while any required version, price, entitlement set or effective window is missing. Business plan pricing must be represented by an individually approved contract/quote, not an invented fixed ceiling.

## 3. Lifecycle model

Subscription states:
- PENDING_PAYMENT: invoice/payment obligation exists but no paid entitlement is granted.
- TRIALING: explicit, eligible, time-bounded trial; no automatic paid conversion.
- ACTIVE: current paid period is reconciled and entitlement snapshot is active.
- PAST_DUE: renewal payment failed or remains unresolved; grace policy applies.
- CANCEL_SCHEDULED: cancellation requested for period end; paid access continues to paid-through time.
- CANCELLED: subscription ended by an authorized cancellation transition.
- EXPIRED: paid-through period ended; paid features are restricted, data remains.
- SUSPENDED: exceptional administrative/security restriction only under a separately authorized policy; not an automatic debt-enforcement state in V0.1.

State transitions require expected aggregate version, authorized actor/command, valid time bounds and append-only audit evidence. Invalid or stale transitions fail closed. State mutation and its audit event must commit atomically or use a transactional outbox with idempotent consumption.

### 3.1 Trial

- Trial duration design: seven days.
- Trial does not auto-convert to a paid plan.
- Explicit customer consent and a new paid invoice/payment flow are required to begin paid service.
- Trial eligibility, abuse controls, card requirement and one-trial-per-store identity policy remain unresolved inputs; do not silently invent eligibility rules.
- Trial expiry may end trial entitlements but must not delete store data or create a paid debt without a separately accepted offer.

### 3.2 Renewal and grace

- Renewal is not considered paid until the renewal invoice and trusted payment evidence reconcile exactly.
- A failed renewal enters PAST_DUE.
- Approved policy provides a seven-day grace period after failed payment.
- During grace, define a versioned feature-access matrix before implementation; do not assume unlimited access or total lockout. Data access/export and customer safety must not be destroyed by billing state.
- Retry schedule, maximum attempts, provider-specific retry behavior and exact notifications remain unresolved; no arbitrary schedule is introduced here.
- UNKNOWN_OUTCOME is neither success nor failure. It remains held for reconciliation and cannot grant a new paid period or trigger duplicate collection.
- After grace expires without reconciled payment, paid features may expire/restrict according to the approved entitlement matrix; data is retained. No automatic debt-based store suspension is authorized.

### 3.3 Cancellation

- Cancellation request is authenticated, tenant-authorized and idempotent.
- Cancellation at period end keeps paid access until the end of the already-paid period.
- Cancellation does not erase invoices, usage history, store data or audit evidence.
- Immediate cancellation/refund, statutory cooling-off and pro-rata refund treatment remain subject to explicit policy and legal review; no refund is inferred merely from a cancellation request.
- A cancellation request cannot rewrite the original invoice or retroactively change a price snapshot.

### 3.4 Plan changes

- Downgrade is scheduled for the next billing period, preserving the currently paid entitlement until then.
- Upgrade proration is unresolved and must remain unavailable until a separate deterministic policy and approval exists.
- Plan changes use new offer snapshots and prospective effective dates. No retroactive price/entitlement mutation.
- Business custom pricing requires an accepted contract version.

## 4. Invoice and payment contract

An invoice is an immutable obligation snapshot issued by the legally responsible supplier after required legal/accounting sign-off. It records:
- invoice ID, tenant/store, supplier identity and invoice type;
- invoice number/sequence where legally required;
- subscription ID, plan and offer versions;
- billing period and issue/due timestamps;
- line items, discounts, tax components and total;
- canonical currency code/exponent and integer amount;
- toman display snapshot and exact conversion rule version;
- terms, tax/legal presentation version and source contract;
- status transitions and correction references.

No invoice is issued by merely creating a checkout session. No invoice is altered after issue; correction is a separate linked credit note/reversal/replacement flow designed after legal review.

Payment evidence is separate from the invoice. A trusted adapter must verify provider identity/account, signature/authenticity, event freshness, invoice association, amount, currency, merchant account, idempotency and final provider state. The current pure reconciliation function is not a signature verifier and cannot stand alone as a trust boundary.

A seller/customer payment claim, browser redirect or unverified webhook is not sufficient evidence to mark an invoice paid. Payment success, entitlement activation and audit event must be committed atomically or durably coordinated. Provider ambiguity remains UNKNOWN_OUTCOME.

## 5. Idempotency and failure handling

- Every logical invoice issuance, payment attempt, provider event, refund request and lifecycle command has a stable idempotency identity and declared uniqueness scope.
- Re-delivery of the same event returns the prior outcome without duplicate invoice, payment, refund, period extension or entitlement grant.
- Same idempotency key with conflicting payload is rejected and audited.
- Payment timeout after provider handoff remains UNKNOWN_OUTCOME; no blind second charge.
- Retry only after authoritative proof of non-execution or provider idempotency for the same logical attempt.
- Refund request reserves refundable amount under lock; cumulative requested/confirmed refunds cannot exceed original captured amount.
- Refund UNKNOWN_OUTCOME remains reserved pending provider reconciliation; no blind retry or premature release.
- All financial corrections are linked append-only events.

## 6. Entitlement boundary

Entitlements are derived from a reconciled subscription state plus immutable plan/entitlement-set version. A plan label or payment callback alone cannot grant access.

- Subscription domain owns subscription lifecycle and plan entitlement snapshots.
- AI Usage domain independently enforces AI quota reservation and consumption. A paid subscription does not bypass AI quota.
- Commission domain independently assesses and settles commission. Subscription payment cannot settle commission.
- Expired subscription restricts paid features but preserves store data and records.
- Entitlement evaluation is server-side and tenant-scoped; client-provided plan or role claims are not authoritative.
- Any grace-period access policy must be explicit, versioned and tested.

## 7. Financial accounting separation

Subscription ledger records only subscription obligations, payments, refunds and corrections. It does not store:
- store customer-sale proceeds;
- commission receivables/settlements;
- AI provider costs or customer AI credit debits.

Subscription payment is not automatically netted against commission or AI costs. Cross-domain reporting is read-only and reconciles to the independent source ledgers.

## 8. Security and audit requirements

- Tenant identity derives from authenticated principal and active membership.
- Privileged plan/price publication, invoice correction, payment verification, refund approval and manual adjustment require dedicated permission, reason and immutable audit evidence.
- Payment adapter credentials are isolated; raw credentials/secrets never enter logs.
- Runtime roles have least privilege; actual RLS/grants and connection-pool tenant context must be tested.
- Cross-tenant negative tests cover invoices, payment events, subscription IDs, idempotency keys, refund requests, exports and audit records.
- No provider-facing endpoint may trust tenant or invoice association solely from an untrusted payload.
- Audit event and lifecycle/payment state must be transactionally consistent.

## 9. Reconciliation and recovery

Daily and event-driven reconciliation must compare:
1. invoice obligations against subscription ledger postings;
2. payment attempts/events against trusted provider evidence;
3. paid invoice state against subscription periods and entitlement snapshots;
4. refunds against original captured amount and refund provider evidence;
5. subscription state against paid-through time and lifecycle audit history;
6. ledger balances against deterministic event reconstruction.

Discrepancies have explicit owner, severity, evidence, status and resolution history. No discrepancy is silently discarded. Outbox/inbox delivery must be idempotent, observable and replay-safe, with retry/dead-letter/manual recovery. Workers remain dormant until separately implemented, tested and authorized.

## 10. Acceptance test matrix

### Offer and currency
- Draft plans cannot be purchased or activated.
- Published offer requires valid price, entitlement set, effective window and approvals.
- Every invoice preserves exact IRR integer amount and toman display snapshot; no IRT or float.
- Quarterly/semiannual/annual discounts calculate exactly with deterministic rounding and a versioned policy.
- Business quote requires accepted contract and immutable price snapshot.

### Lifecycle
- Initial payment pending does not grant paid entitlement.
- Trial is time-bounded and never auto-converts to paid.
- Renewal requires exact reconciled invoice payment.
- Failed payment enters PAST_DUE and seven-day grace policy is enforced by tested state/time rules.
- UNKNOWN_OUTCOME cannot be marked paid or failed without reconciliation.
- Cancellation at period end preserves paid access until paid-through.
- Expiry restricts features but never deletes store data.
- Downgrade is next-period; upgrade proration rejects while undefined.

### Payment/refund
- Invalid signature, wrong account, stale event, amount/currency mismatch, invoice mismatch and duplicate/conflicting idempotency are rejected.
- Replayed event cannot double-charge or double-activate.
- Refund reservation and cumulative limits are concurrency-safe.
- Refund UNKNOWN_OUTCOME remains reserved pending evidence.
- Refund/reversal never mutates original invoice/payment entries.

### Isolation and recovery
- Cross-tenant access denied for every aggregate and event.
- Actual runtime RLS/grants and pooled-connection reset verified.
- State, audit and outbox transaction boundaries are atomic/durable.
- Rebuild and reconciliation produce deterministic balances and explicit discrepancies.
- Tests and CI results are recorded against exact reviewed HEAD.

## 11. Open inputs and blockers

- Trial eligibility/card/abuse rules.
- Grace-period entitlement feature matrix and exact notices.
- Retry count, cadence and provider-specific semantics.
- Upgrade proration and immediate cancellation/refund rules.
- Invoice legal issuer/type/sequence/tax presentation and retention.
- Provider selection, account mapping, signature verification, idempotency and reconciliation.
- Final runtime prices and entitlement version publication; approved design prices are not yet active.
- Legal/accounting written sign-off for Iranian entity, tax and invoice treatment.
- Operational support and dispute handling process.

## 12. Implementation sequence (not authorization)

1. Approve this logical contract and close open commercial policy inputs.
2. Define subscription/invoice/payment/refund schema with tenant keys and append-only rules.
3. Prepare safe migration expansion/backfill/validation plan; do not mutate production data before authorization.
4. Implement invoice issuance and immutable snapshots.
5. Implement trusted provider adapter and payment reconciliation.
6. Implement subscription persistence/API wiring and lifecycle audit/outbox.
7. Implement renewal, grace and expiry workers only after explicit activation authorization.
8. Implement refund provider handoff and reconciliation.
9. Complete entitlement integration and exact-HEAD tests.
10. Complete security, restore, legal/accounting and independent integrated audit.

## 13. Approval boundary

**Status:** DRAFT — TECHNICAL DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION.  
**Founder policy:** DEC-FIN-05 and related decisions remain authoritative.  
**Implementation authorization:** NOT GRANTED.  
**Provider/paid test:** NOT AUTHORIZED.  
**Invoice/payment/entitlement activation:** NOT READY / NOT AUTHORIZED.  
**Legal/tax readiness:** NOT VERIFIED.


## V1 six-tier catalog reconciliation (2026-12-13)

The current commercial design source of truth is `docs/product/RINOVYX-PRICING-AND-QUOTA-POLICY-001.md`, revision R0.3.0, catalog version `2026-12-10.2`. It supersedes this document's older four-plan names and price anchors, and supersedes its proposed quarterly/semiannual/annual discounts.

The six design identities are Free, Base, Professional, Commercial, Enterprise and Special. Monthly price/capacity design anchors are:
- Free: 0–3 active products, free.
- Base: 4–30 active products, 448,500 toman/month.
- Professional: 31–100 active products, 1,048,500 toman/month.
- Commercial: 101–300 active products, 2,235,000 toman/month.
- Enterprise: 301–1,000 active products, custom quote.
- Special: above 1,000 active products, custom quote.

These are design anchors only, not public offers or purchasable prices. No trial or billing-period discount is approved by the current catalog. The in-code plan catalog now reflects these six identities, but every plan remains draft with null price/entitlement versions and no effective window. No checkout, invoice issuance, provider integration or entitlement activation is enabled.
