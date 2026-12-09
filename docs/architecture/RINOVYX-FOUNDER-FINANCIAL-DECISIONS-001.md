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
| DEC-FIN-03 — Refunds/cancellations | Cancelled or unfulfilled orders produce no final commission. Full refunds reverse the full related commission; partial refunds create proportional linked adjustments. Chargebacks remain disputed/held until outcome. Never edit posted entries. | Preserves append-only ledger and prevents commission on revenue ultimately returned. | PENDING |
| DEC-FIN-04 — Commission rate governance | Per-store, agreement-versioned rate; Founder approval for rate schedule and authorized platform finance provisioning; effective-dated, immutable snapshots; no retroactive rate change. | Prevents silent rate changes and supports auditable seller contracts. | PENDING |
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

## 4. Founder response protocol

For each decision, Founder may record:
- **APPROVE** — approve the exact recommended default as policy/design.
- **REVISE** — provide replacement wording/value.
- **HOLD** — keep unresolved and block dependent work.

Approval of a policy/design is not implementation permission. Any code, migration, provider, paid test, worker, automatic enforcement, financial activation, merge, release or deployment requires its own explicit authorization.

## 5. Current gate

**DEC-FIN-01 and DEC-FIN-02 are APPROVED as policy/design decisions.** DEC-FIN-03 through DEC-FIN-05 and DEC-FIN-07 through DEC-FIN-10 remain pending. DEC-FIN-06 price anchors/discounts remain approved for design only; publication and activation remain separately gated.

**Next required Founder decisions:** DEC-FIN-03 and DEC-FIN-04, covering refunds/chargebacks and commission-rate governance.
