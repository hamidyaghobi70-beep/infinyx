# RINOVYX Founder Financial Decision Brief
**ID:** RINOVYX-FOUNDER-FIN-DECISIONS-001 | **Revision:** R0.1.0
**Status:** DRAFT — RECOMMENDATIONS ONLY — FOUNDER DECISIONS PENDING
**Parent:** RINOVYX-FINANCIAL-IMPLEMENTATION-BACKLOG-001.md

> This document proposes defaults for Founder review. No recommendation below is an approved commercial policy unless the Founder explicitly approves the exact decision. It does not authorize implementation, provider connection, paid testing, worker activation, billing, suspension, merge, release or deployment.

## 1. Decisions requiring Founder disposition

| ID | Recommended default | Why | Decision state |
|---|---|---|---|
| DEC-FIN-01 — Commission eligibility | V0.1 commission applies only to fulfilled orders with auditable INFINYX/RINOVYX campaign attribution. Unattributed/organic sales are excluded. | Aligns the fee with demonstrable incremental contribution, limits seller disputes and matches current runtime behavior. Broader all-sales commission requires a separate opt-in contract and reliable measurement. | **FOUNDER APPROVED** |
| DEC-FIN-02 — Commission basis | Net merchandise amount actually collected: exclude separately identified tax and shipping; subtract discounts; apply refund/chargeback adjustments. Do not calculate from a single opaque order total. | Easier to explain and reconcile; avoids charging commission on pass-through tax/shipping or amounts the seller did not retain. | **FOUNDER APPROVED** |
| DEC-FIN-03 — Refunds/cancellations | Cancelled or unfulfilled orders produce no final commission. Full refunds reverse the full related commission; partial refunds create proportional linked adjustments. Chargebacks remain disputed/held until outcome. Never edit posted entries. | Preserves append-only ledger and prevents commission on revenue ultimately returned. | **FOUNDER APPROVED** |
| DEC-FIN-04 — Commission rate governance | Per-store, agreement-versioned rate; Founder approval for rate schedule and authorized platform finance provisioning; effective-dated, immutable snapshots; no retroactive rate change. | Prevents silent rate changes and supports auditable seller contracts. | **FOUNDER APPROVED** |
| DEC-FIN-05 — Subscription lifecycle | Keep 7-day trial as a proposal only; one trial per eligible store subject to abuse controls. Renewal requires advance notice; payment failure enters a defined grace/dunning state; expiry restricts paid features but preserves store data. Refund/proration rules must be disclosed before sale. | Predictable customer experience and safer entitlement enforcement. Exact trial and grace periods still need approval. | PENDING |
| DEC-FIN-06 — Plan pricing/discounts | Retain approved design anchors: Basic 299,000; Professional 699,000; Pro 1,490,000; Business from 3,900,000 toman/month contract-based. Proposed prepay discounts: quarterly 5%, semiannual 10%, annual 15%. Do not publish yet. | Keeps the current design baseline stable while economics, taxes and terms are validated. | DESIGN BASELINE APPROVED; PUBLICATION PENDING |
| DEC-FIN-07 — AI quota | Use plan-included monthly credits with explicit usage units, hard tenant-level reservation limits and separately disclosed top-up/overage only after provider cost benchmarking. No unlimited AI usage. | Protects margin and prevents concurrent requests exceeding quota. Quota numbers remain unapproved until measured. | PENDING |
| DEC-FIN-08 — AI unknown outcome | If provider handoff outcome or billable usage is ambiguous, mark UNKNOWN_OUTCOME, reserve the disputed amount/credit, reconcile against provider evidence, and do not auto-retry or double-charge. | Prevents duplicate model execution and disputed usage charges. | PENDING |
| DEC-FIN-09 — 24-hour commission payment enforcement | Keep due timestamp at seller-confirmed customer payment + 24 hours, but use notice + manual finance review initially. No automatic store suspension in V0.1 until worker, appeal, recovery and explicit activation approval pass. | Avoids wrongful suspension from timing, dispute or worker failures while retaining the contractual due-time concept. | PENDING |
| DEC-FIN-10 — Legal/tax/currency | Use IRR as canonical currency code, toman as display denomination with exact 10:1 conversion; obtain Iran-specific legal/accounting review of invoices, tax, merchant agreement, commission and refund language before publication. | Avoids nonstandard currency codes and unreviewed legal commitments. | PENDING |

## 2. Recorded Founder decision — 2026-12-10

Founder explicitly approved the recommended defaults for DEC-FIN-01 and DEC-FIN-02:

- **DEC-FIN-01 — APPROVED:** V0.1 commission eligibility is limited to fulfilled orders with auditable INFINYX/RINOVYX campaign attribution. Unattributed/organic sales are excluded from this commission policy.
- **DEC-FIN-02 — APPROVED:** Commission basis is net merchandise amount actually collected: separately identified tax and shipping are excluded; discounts reduce the basis; refunds/chargebacks are handled through linked adjustments under the approved policy. The current opaque `total_minor_units` field alone is insufficient to implement this basis correctly.
- **Founder note:** No implementation authorization is granted. These approvals settle policy/design only; code, schema, migrations, provider connections, paid tests, worker activation, automatic suspension, billing activation, merge, release and deployment remain separately gated.

## 2.2 Recorded Founder decision — 2026-12-10

Founder explicitly approved DEC-FIN-03 and DEC-FIN-04 as policy/design decisions:

- **DEC-FIN-03 — APPROVED:** Refund, cancellation, full/partial refund and chargeback policy is approved. All corrections must be independent financial records linked to the original transaction; posted historical records must never be deleted or edited.
- **DEC-FIN-04 — APPROVED:** Each store must have an independent, versioned commission agreement. Rate changes require authorized approval, a new recorded version and store acceptance. Retroactive rate changes are prohibited. If no valid effective rate exists, commission assessment must fail closed.
- **Founder authorization boundary:** These approvals cover policy and architecture only. They do not authorize implementation, code changes, database migrations, provider/payment-gateway connections, financial activation, publication, merge or release.

## 3. Technical consequences of the approved decisions

### Commission
- Current campaign-attribution requirement remains in V0.1; do not broaden eligibility without a separate decision and implementation review.
- The current `total_minor_units` basis is insufficient to prove net merchandise amount. Order data must expose merchandise subtotal, discounts, tax, shipping and refund components separately before the recommended basis can be implemented.
- Effective commission rate must be resolved from a versioned agreement snapshot. No default rate is implied.
- Seller payment receipt remains seller attestation of customer payment, with database-owned timestamp; it is not proof that the seller paid RINOVYX.
- The 24-hour outbox remains dormant until independent operational approval.

### Subscription
- Four plans remain draft catalog entries until price and entitlement versions are explicitly published.
- Trial, grace, renewal, dunning, proration, cancellation and refund behavior must be specified as state transitions before API/provider implementation.
- Subscription expiry must not delete store/customer/order data.

### AI usage and cost
- Plan quotas cannot be responsibly finalized without provider/model benchmarks and measured infrastructure cost.
- Reservation must precede billable execution; usage commits exactly once.
- Provider price schedules and usage records must be versioned and reconcilable.
- AI usage, AI cost and subscription payments remain distinct from commission obligations.

## 3.1 Decision preparation — DEC-FIN-03 and DEC-FIN-04 (not approved)

This section prepares the next Founder decisions from the current design and repository evidence. It is not a decision record and does not authorize implementation.

### DEC-FIN-03 — Refunds, cancellations, partial refunds and chargebacks

**Repository evidence:** The commission domain already has dispute and adjustment concepts/routes, and the financial ledger is intended to preserve posted history. The source-review baseline does not prove a complete end-to-end refund-to-order-to-commission workflow or a payment-provider refund integration. The approved DEC-FIN-02 basis requires the order to expose merchandise, discount, tax and shipping components independently; without these components, proportional net-merchandise adjustments cannot be calculated reliably.

**Recommended policy for Founder review:**
1. Cancelled or unfulfilled orders: no final commission assessment. If a provisional assessment exists, reverse it with a linked, auditable event; never delete or edit the original entry.
2. Full customer refund: reverse the full commission attributable to the refunded merchandise amount, using a linked adjustment against the original assessment.
3. Partial customer refund: adjust commission proportionally to the refunded eligible merchandise amount, bounded by the original eligible basis and the applicable agreement snapshot. Tax/shipping refunds do not independently alter commission because those components were excluded from the basis.
4. Chargeback or payment reversal: mark the affected amount disputed/held; do not treat the claim itself as a final refund. When evidence establishes the outcome, post a linked reversal or release the hold through an auditable resolution.
5. Duplicate, out-of-order or ambiguous refund events: enforce idempotency by source event and original assessment; preserve UNKNOWN_OUTCOME/dispute state until reconciled. Never retry a financial side effect blindly.
6. If the seller has already paid the commission: record a seller credit/receivable offset or separately approved repayment workflow; do not silently debit a future payout or mutate a settled ledger entry.

**Important boundary:** Approval of this policy would settle the accounting rules only. Provider refund execution, collection, automatic netting, suspension and worker activation remain separate authorization gates.

### DEC-FIN-04 — Commission rate governance

**Repository evidence:** Assessment requires an effective tenant-specific rate rule and fails closed when none exists. Merchant self-service rate mutation is disabled. The reviewed platform finance router did not establish a complete Founder-approved rate-provisioning workflow. No numeric default rate is approved by this brief.

**Recommended policy for Founder review:**
1. Each store has a written, accepted Commission Agreement with an explicit rate, eligible attribution scope, basis, effective-from timestamp, currency, version and acceptance evidence.
2. Rate changes create a new immutable agreement version. No retroactive rate changes.
3. The assessment snapshots the exact agreement version and rate used; later agreement changes never rewrite an existing assessment.
4. A rate becomes effective only after authorized platform finance provisioning and required Founder approval under a documented approval matrix. Store users cannot change their own rate.
5. A change requires advance notice and explicit store acceptance before the effective date. If acceptance is absent, the previous agreement remains effective or new commission assessments are blocked according to the contract; no silent rate substitution.
6. Missing, expired, conflicting or not-yet-effective rate agreement: fail closed; do not infer a default rate.
7. Numeric rate schedules, negotiation bands, grandfathering, and any plan-based commission discounts remain unresolved and require separate commercial approval.

**Decision dependency:** DEC-FIN-01 and DEC-FIN-02 are approved. DEC-FIN-04 must not weaken the approved campaign-attribution boundary or net-merchandise basis.

### Cross-decision acceptance conditions

- One source of truth for order merchandise subtotal, discounts, tax, shipping, refund and chargeback amounts, with currency and immutable event references.
- Exact deterministic commission recomputation against the original agreement version and original eligible basis.
- Append-only linked reversal/adjustment records, idempotent event processing and full audit actor/reason/evidence.
- Explicit distinction between disputed, refunded, reversed, credited, paid and outstanding states.
- No seller self-approval of rate changes or verification of their own commission settlement.
- Contract language and operational notices reviewed for the applicable jurisdiction before customer publication.

## 4. Founder response protocol

For each decision, Founder may record:
- **APPROVE** — approve the exact recommended default as policy/design.
- **REVISE** — provide replacement wording/value.
- **HOLD** — keep unresolved and block dependent work.

Approval of a policy/design is not implementation permission. Any code, migration, provider, paid test, worker, automatic enforcement, financial activation, merge, release or deployment requires its own explicit authorization.

## 5. Current gate

**DEC-FIN-01 through DEC-FIN-04 are APPROVED as policy/design decisions.** DEC-FIN-05, DEC-FIN-07, DEC-FIN-08, DEC-FIN-09 and DEC-FIN-10 remain pending. DEC-FIN-06 price anchors/discounts remain approved for design only; publication and activation remain separately gated.

**Next required Founder decisions:** DEC-FIN-05 (subscription lifecycle), followed by DEC-FIN-07 (AI quota policy). Numeric commission rates remain unapproved and require a separate commercial decision.
