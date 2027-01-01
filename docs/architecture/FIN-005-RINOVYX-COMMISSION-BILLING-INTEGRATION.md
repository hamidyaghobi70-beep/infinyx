> **JANUARY 2027 SUPERSESSION NOTICE — COMMISSION TRIGGER AND BASIS.** This draft's seller-remitted billing design and its December buyer-deposit replacement note both predate the current model. Current target is a seller-paid flat 7% commission on final discounted merchandise value, excluding tax/shipping, assessed once at seller acceptance—not on fulfilled/attributed/receipt-confirmed sale. The 24-hour clock, payment submission and suspension concepts are not approved current runtime. Preserve technical security/reconciliation ideas only after independent review. See draft [PR #429](https://github.com/hamidyaghobi70-beep/infinyx/pull/429).

# FIN-005 — Commission Billing Integration

> **SUPERSEDED FOR CURRENT V1 (2026-12-20).** This draft describes seller-paid commission billing after a sale. Current V1 instead collects a refundable buyer deposit equal to 7% of the merchandise basis and applies it to the seller's flat 7% commission only after buyer confirmation or expiry of the seller-notice 2-hour objection window without a timely objection, subject to applicable law. A timely objection pauses settlement. Do not implement seller remittance, invoicing or payment-attempt flows from this design for V1; use the current V1 commission-reconciliation contract.

**ID:** RINOVYX-FIN-005 | **Revision:** R0.1.0 | **Status:** DRAFT — DESIGN ONLY — RELEASE HOLD

## Purpose
Define integration between the existing commission domain and shared payment evidence/reporting without merging commission with subscription or AI billing.

## Source of obligation
Commission eligibility derives from the applicable versioned store-specific Commission Agreement and qualifying order/sale event. Seller confirmation of customer payment uses a database-owned timestamp and existing order evidence/dispute rules.

## Lifecycle
SALE_RECORDED → PAYMENT_CONFIRMED → ELIGIBILITY_REVIEWED → COMMISSION_ASSESSED → INVOICED → PAYMENT_PENDING → RECONCILED.

Disputed, returned, cancelled or refunded orders use separately approved exception/adjustment policies. The previously designed 24-hour commission payment period must be verified against authoritative commission documents for trigger, clock semantics, notices and suspension enforcement before activation.

## Ledger invariants
- Assessments reference order, store, agreement version, rate snapshot and eligibility evidence.
- Assessment is idempotent per qualifying order and agreement basis.
- Settlement follows trusted reconciliation.
- Corrections use linked adjustments/reversals.
- Subscription invoices and AI usage never enter commission ledger.
- Commission payment cannot activate or extend subscription.

## Integration
Commission owns assessment, obligation and settlement state. Shared payment infrastructure may carry provider evidence; commission-specific reconciliation determines settlement. Cross-domain reporting is read-only.

## Acceptance
No assessment without qualifying evidence; duplicate events do not duplicate obligations; payment matches invoice/store/currency/amount; disputes remain visible; adjustments preserve evidence; domains remain isolated.

## Open decisions
Commission basis, exclusions, returns/refunds, attribution disputes, contract variations, 24-hour clock semantics, legal enforceability, notices and suspension policy require verification and approval.

## Non-authorization
No commission rate/agreement change, provider connection, collection, settlement, suspension enforcement, migration, worker or production activation is authorized.

## Repository implementation status (R0.1.1)

The current branch has a real commission runtime foundation:
- Seller payment-receipt endpoint records the seller's assertion of full customer payment; the database owns `received_at`, enforces amount/currency/order matching, and makes receipt evidence immutable.
- Commission assessment requires a fulfilled, campaign-attributed order, a recorded payment receipt and an effective versioned store commission rate. Assessment is idempotent per tenant/order and posts a commission entry to `rinovyx_financial_ledger`.
- Daily statements, disputes, adjustments, payment submissions and platform-only verification/rejection routes exist.
- Store payment submission is not self-verification: platform finance verification/rejection requires the separate platform permission boundary and fresh MFA step-up.

The 24-hour due timestamp is concretely derived from seller receipt time. The receipt route inserts a durable suspension-evaluation outbox item due at receipt + 24 hours. The route explicitly describes this work as dormant: insertion does not start a worker, scheduler or automatic suspension. Migrations 042–046 provide outbox validation/claim/lease/recovery safeguards, but no active worker was found in the reviewed source/scripts inventory.

Important boundary: this is a commission obligation and seller payment-evidence flow, not custody or transfer of customer funds. The 24-hour deadline and automatic suspension must not be described as operationally enforced until a worker, monitoring, retry/dead-letter handling and recovery are implemented and verified. Commission rate self-service is disabled; assessment fails closed if no effective rate rule exists.


## Commission eligibility and basis constraints (R0.1.2)

The inspected assessment implementation currently accepts only orders that are both fulfilled and campaign-attributed (`campaign_id` must be present). Organic/unattributed orders are rejected as ineligible by this path. This is a material scope constraint: if the commercial agreement intends commission on all qualifying store sales, the campaign-only condition must be reconciled before implementation changes or customer commitments.

The current order schema has no separate tax/shipping fields, and the assessment path uses the order's `total_minor_units` as the eligible merchandise basis for this release. The stored field is named `eligible_net_minor_units`, but the reviewed path does not independently subtract tax, shipping, discounts or returns. Do not describe this as a fully normalized net-sales basis until those components and adjustment rules are modeled.

The rate lookup requires an effective tenant rate rule. Merchant self-service rate mutation is disabled, and no rate-provisioning route was identified in the inspected platform finance router. The code comments state that no commission rate is Founder-approved and assessment fails closed when no effective rule exists. Rate governance/provisioning therefore remains a prerequisite, not a completed customer-facing workflow.


## DEC-FIN-09 policy proposal addendum (R0.1.2)

Detailed due/overdue, notice, dispute, UNKNOWN_OUTCOME, manual review, restriction and reinstatement policy is proposed in `docs/architecture/RINOVYX-DEC-FIN-09-COMMISSION-OVERDUE-ENFORCEMENT-POLICY-001.md`.

The recommended V0.1 policy keeps the existing database-owned receipt timestamp + 24-hour due calculation, but changes enforcement posture to overdue manual review only; no automatic suspension. Disputed amounts and unresolved payment outcomes are protected from enforcement until resolved. Payment submission is not settlement; trusted finance verification is required.

Repository evidence still indicates the outbox path is dormant and no active worker was established in the reviewed source/scripts inventory. This addendum does not authorize activation or implementation.


## DEC-FIN-09 Founder approval addendum (R0.1.3)

Founder approved DEC-FIN-09 on 2026-12-10: the 24-hour clock is based on immutable database-owned seller customer-payment receipt time; after expiry the obligation enters notice and manual finance review; V0.1 does not permit automatic store suspension. A dispute pauses enforcement for the disputed amount; partial payment reduces the balance only by the verified amount; UNKNOWN_OUTCOME remains unresolved until reliable evidence is available. Any future restriction requires separate Founder decision and operational authorization with notice, appeal, human review and reinstatement safeguards. Store data and records are never deleted because of debt.

This approval is policy/architecture only. The outbox remains dormant unless separately implemented and authorized. No worker activation, suspension, provider connection, money movement, code change, migration, publication, merge, release or deployment is authorized.


## DEC-FIN policy reconciliation and order financial contract (R0.2.0)

This addendum supersedes conflicting "open decisions" language in earlier sections only to the extent that a Founder policy decision is now recorded. It does not claim implementation readiness.

### Approved policy inputs
- DEC-FIN-01: V0.1 commission eligibility is limited to fulfilled orders with auditable RINOVYX/INFINYX campaign attribution; organic/unattributed orders are excluded.
- DEC-FIN-02: commission basis is net merchandise actually collected; separately identified tax and shipping are excluded; allocated discounts reduce the basis; refunds/chargebacks use linked adjustments.
- DEC-FIN-03: cancellations, full/partial refunds and chargebacks use append-only linked financial corrections; no historical posting is deleted or overwritten.
- DEC-FIN-04: each store requires its own accepted, immutable, versioned commission agreement; rate changes are prospective only; missing/ineffective agreement fails closed.
- DEC-FIN-09: the 24-hour due clock starts at immutable database-owned seller full-payment receipt time; overdue handling is notice and manual finance review only in V0.1; no automatic suspension. Disputes protect the disputed amount; verified partial commission payment reduces only the verified balance.
- DEC-FIN-10: RINOVYX does not custody, escrow, split-settle or pay out store customer-sale proceeds in V0.1; supplier/invoice boundaries remain subject to written Iran-specific legal/accounting review.

### Still-open commercial/technical inputs
- Numeric commission rate and the actual accepted agreement for each store remain unset. DEC-FIN-04 approves rate governance, not a universal numeric rate.
- Provider-specific payment verification, idempotency and reconciliation evidence remain unverified.
- The existing assessment path currently uses `total_minor_units`; it is not compliant evidence of the DEC-FIN-02 net-merchandise basis while order discount/tax/shipping components are absent.
- Existing seller receipt represents full customer payment equal to order total. Partial customer payment is not enabled in V0.1.
- Existing outbox remains dormant; manual review is the approved V0.1 enforcement posture.

### Required technical contract
See `docs/architecture/RINOVYX-ORDER-FINANCIAL-DATA-CONTRACT-001.md` (R0.1.0). That document defines the target order amount decomposition, deterministic discount allocation, full-payment receipt semantics, net-merchandise commission basis, component refund allocations, append-only controls and acceptance tests.

**Current status:** commission runtime foundation exists, but net-merchandise basis alignment is NOT IMPLEMENTED / NOT ACCEPTANCE-TESTED. No code, migration, rate provisioning, provider, worker, billing or financial activation is authorized by this addendum.
