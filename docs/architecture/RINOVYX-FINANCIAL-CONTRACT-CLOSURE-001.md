> **JANUARY 2027 SUPERSESSION NOTICE — COMMISSION POLICY/CONSUMER BOUNDARY.** This is a historical technical design from the earlier PR #177 / hybrid-revenue / seller-remitted commission lineage. Its existing banner's reference to the December 20 buyer-paid refundable deposit and its fulfillment/campaign/receipt-gated commission assumptions are themselves superseded. Current target: seller-paid flat 7% commission at seller acceptance on final discounted merchandise value, excluding tax/shipping; buyer pays seller directly; RINOVYX-funded buyer credit is a separate liability with a distinct seller receivable; no RINOVYX-managed two-hour delivery deadline applies. Preserve useful immutable snapshot, discount allocation, currency, tenant-isolation and audit concepts only after review. Do not reuse the old receipt/fulfillment/campaign commission trigger or claim the target is implemented. Current gap review: draft [PR #429](https://github.com/hamidyaghobi70-beep/infinyx/pull/429) and [PR #430](https://github.com/hamidyaghobi70-beep/infinyx/pull/430).

> **HISTORICAL TECHNICAL BASELINE — NOT THE CURRENT V1 COMMERCIAL CONTRACT (2026-12-20).** This artifact belongs to the earlier PR #177 / hybrid-revenue / seller-remitted commission design. Its technical findings may remain useful as historical evidence, but its DEC-FIN-01/02/04/05/09 commercial assumptions, subscription model, commission eligibility/basis, per-store rates, seller remittance and 24-hour enforcement are superseded for current V1. Use the founder-approved current-model contract, canonical decision register and current buyer-deposit reconciliation contract before implementation. Reuse only technical patterns independently verified as compatible; this document does not authorize implementation, migration, payment, provider, merge, release or deployment.

# RINOVYX — Financial Contract Closure
**ID:** RINOVYX-FIN-CONTRACT-CLOSURE-001  
**Revision:** R0.1.0  
**Status:** DRAFT — TECHNICAL DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION  
**Scope:** Currency and money representation, order amount decomposition, commission calculation inputs, financial-domain ownership, invoice boundaries and acceptance evidence.  
**Parent decisions:** DEC-FIN-01 through DEC-FIN-10; DEC-SEC-01; FIN-001; FIN-005; FIN-006; FIN-007.

> This document reconciles approved Founder policy with repository evidence and defines the technical contract required before implementation. It does not authorize code changes, schema migrations, database role/RLS changes, provider connections, paid tests, invoice issuance, collection, money movement, worker activation, billing activation, publication, merge, release or deployment.

## 1. Executive disposition

The current repository has a commission-specific PostgreSQL ledger and order/payment-receipt foundations. It does not yet provide the complete financial contract required by the approved policies.

The following gaps are release-blocking:
1. Order amounts are not decomposed into merchandise, discounts, tax and shipping.
2. Commission assessment currently consumes `total_minor_units`; this cannot prove the approved net-merchandise basis.
3. Customer payment receipt currently represents full order payment; component-level allocation and partial customer-payment semantics are not established.
4. Subscription and AI Usage/Cost do not have proven operational ledgers and end-to-end reconciliation.
5. Currency conversion and immutable customer-facing toman snapshots need a single enforced contract across order, subscription, commission and invoice records.
6. Invoice ownership is designed, but legal supplier identity and Iranian statutory invoice treatment remain subject to written legal/accounting review.

**Disposition:** financial contract is NOT CLOSED; implementation and customer billing remain NOT READY.

## 2. Currency and denomination contract

### 2.1 Canonical representation

- Persist the canonical ISO 4217 currency code as `IRR` for Iranian rial-denominated financial records, subject to verification against the runtime currency metadata and the approved legal/accounting representation.
- Use the ISO-defined minor-unit exponent for IRR. Do not invent a nonstandard ISO currency code such as `IRT`.
- Toman is a customer-facing denomination, not a separate ISO 4217 currency code.
- The exact conversion is 1 toman = 10 rials. Conversion must use integer arithmetic only.
- A displayed toman amount of 299,000 therefore corresponds to 2,990,000 rial units when the persisted IRR exponent is zero. The same exact rule applies to all approved design price anchors.
- Never use floating-point arithmetic for financial conversion, calculation, comparison or persistence.

### 2.2 Immutable amount snapshot

Every price, order, invoice, commission assessment and correction must preserve:
- canonical `currency_code`;
- canonical `currency_minor_unit_exponent`;
- canonical integer amount in IRR minor units;
- original customer-facing amount in toman as an integer;
- display denomination identifier (for example `TOMAN`);
- exact conversion numerator/denominator or immutable conversion-rule version;
- price/agreement/policy version and the timestamp at which the snapshot became effective.

The displayed toman value is not an independently mutable balance. It must be reproducible from the canonical amount and the recorded conversion rule.

### 2.3 Validation

Before implementation:
- Confirm the runtime metadata returned for IRR and pin an automated contract test to the expected exponent.
- Test 1, 10, 299,000 and large boundary values in both directions.
- Reject unsupported currency codes, mismatched exponents, fractional toman values where the product contract does not permit them, overflow and lossy conversion.
- Keep original provider currency/amount evidence separate from normalized ledger values where a provider is eventually approved.

## 3. Order amount decomposition

### 3.1 Required authoritative components

The order aggregate must expose immutable or versioned, auditable components sufficient to calculate customer payable and commission basis independently:

| Component | Meaning | Commission treatment |
|---|---|---|
| Merchandise subtotal | Sum of eligible merchandise line amounts before discounts | Starting basis |
| Merchandise discount | Discount allocated to merchandise lines | Reduces basis |
| Merchandise net | Merchandise subtotal less allocated merchandise discount | Eligible ceiling |
| Tax amount | Separately identified tax attributable to the order | Excluded |
| Shipping amount | Separately identified shipping/delivery charge | Excluded |
| Other non-merchandise charges | Explicitly typed pass-through or service amounts | Excluded unless a later approved policy says otherwise |
| Customer payable total | Exact amount due from customer after all components | Payment matching only; not commission basis |
| Customer amount received | Amount supported by immutable seller receipt/payment evidence | Bounds the amount treated as collected |
| Merchandise refund | Refund allocated to eligible merchandise | Reduces collected eligible basis |
| Tax/shipping refund | Refund allocated to excluded components | Does not independently change commission basis |

Line-level discount allocation must be deterministic and sum exactly to the order-level merchandise discount. Rounding residuals must be assigned by a documented deterministic rule and covered by tests.

### 3.2 Commission basis formula

For V0.1, where the approved seller receipt path attests full customer payment only, the eligible merchandise basis is:

`eligible_basis = merchandise_subtotal - merchandise_discount_allocated - merchandise_refunds`

subject to all of the following:
- order is fulfilled;
- approved campaign attribution is present and auditable;
- a valid, accepted and effective versioned store commission agreement exists;
- a valid immutable customer-payment receipt proves the full order payable was received;
- eligible basis is non-negative and uses the order's canonical currency snapshot;
- chargeback/dispute holds and refund adjustments are applied according to DEC-FIN-03 and the applicable policy version.

The formula must not use customer payable total as a substitute for net merchandise. Tax, shipping and other excluded components must never silently enter the commission basis.

**Partial customer payment:** not enabled by this contract. If introduced later, it requires a separate policy decision and a deterministic component-allocation rule. A partial payment must not be treated as full receipt or commission eligibility by inference.

### 3.3 Required assessment snapshot

Each assessment must retain:
- order and tenant identity;
- campaign and attribution evidence reference;
- fulfilment evidence reference/time;
- seller customer-payment receipt identity/time;
- merchandise subtotal and allocated discounts;
- excluded tax/shipping/other components;
- merchandise refunds/chargebacks and linked adjustment references;
- eligible net merchandise basis;
- canonical currency/exponent and original display denomination snapshot;
- commission agreement ID, immutable version, accepted evidence and effective interval;
- exact rate in basis points and calculation/rounding policy version;
- deterministic calculated commission amount;
- idempotency identity, actor/service identity and correlation ID.

No default rate may be inferred. Missing, expired, unaccepted or conflicting agreement must fail closed.

## 4. Financial domain and ledger ownership

The three financial domains remain independent:

### 4.1 Subscription ledger
Owns plan/price/entitlement versions, subscription obligations, invoice snapshots, payment evidence, renewal/refund adjustments and subscription state transitions. It cannot post commission entries or mutate AI usage balances.

### 4.2 AI Usage and Cost ledgers
Keep customer credit liability/usage separate from provider cost evidence:
- AI credit grants and reservations;
- request-level usage settlement and correction;
- provider/model pricing version;
- provider-reported cost and reconciliation variance;
- UNKNOWN_OUTCOME reservation and evidence-based resolution.

A customer credit debit is not automatically equal to provider cost or subscription revenue. No cross-domain netting is allowed.

### 4.3 Commission ledger
Owns commission assessment, receivable, statement, dispute, adjustment, seller payment submission and platform verification/settlement evidence. Customer sale proceeds remain with the store in V0.1; RINOVYX does not custody, escrow, split-settle or pay out those proceeds.

### 4.4 Read-only reporting

A reporting projection may aggregate domain-owned records, but it:
- is read-only;
- retains source domain, source record and currency identity;
- cannot create or mutate source obligations;
- cannot net balances across domains;
- exposes reconciliation differences instead of hiding them.

## 5. Invoice and payment boundary

- Subscription, RINOVYX commission and store-to-customer sale invoices remain separate records with a legally responsible supplier identity.
- Each invoice references exactly one source obligation and one owning domain.
- Payment evidence is not a tax-invoice acknowledgement; tax acknowledgement is not payment evidence.
- Provider event identity, amount, currency, merchant account and invoice linkage must be verified and idempotent before domain state changes.
- Ambiguous outcomes remain UNKNOWN_OUTCOME and are not retried blindly.
- V0.1 does not collect, custody, escrow, split-settle or pay out store customer-sale proceeds.
- No statutory tax invoice may be issued on behalf of a store without written legal/tax review and separately authorized lawful delegated-invoicing design.
- Written Iran-specific legal/accounting sign-off is mandatory before commercial publication, subscription/commission billing activation or tax integration.

## 6. Append-only correction contract

Refunds, chargebacks, disputes, reversals, invoice corrections and manual adjustments must:
- create new linked records;
- reference the original obligation, payment, invoice or assessment;
- preserve original amount, currency, policy and agreement snapshots;
- carry reason, evidence, actor, timestamps and idempotency identity;
- never update/delete a posted historical financial entry;
- remain quarantined while UNKNOWN_OUTCOME or disputed evidence is unresolved.

A correction in one domain must not silently mutate another domain's ledger.

## 7. Repository evidence and current mismatch

Evidence at the reviewed branch snapshot:
- `migrations/026_rinovyx_orders.cjs` stores currency/exponent, subtotal and total, and enforces total equals subtotal and exact item sum. It has no independent discount, tax or shipping components.
- `migrations/041_rinovyx_order_payment_receipts.cjs` stores database-owned receipt time and validates receipt amount/currency against the order total; the route represents seller attestation of full customer payment.
- `src/api/rinovyx-commission-router.ts` assesses commission from `total_minor_units`, despite naming the stored result `eligible_net_minor_units`.
- `migrations/034_rinovyx_store_commission_rate_rules.cjs` establishes immutable tenant-scoped rate rules; no complete Founder-approved provisioning and merchant acceptance workflow was established.
- `migrations/030_rinovyx_daily_settlement_ledger.cjs` and the commission assessment path establish a commission-specific ledger foundation.
- FIN-007 source review does not establish separate operational subscription and AI ledgers or end-to-end cross-domain reconciliation.
- `src/money/iso4217.ts` validates ISO currency metadata and performs decimal-safe integer conversion; it does not by itself enforce the full IRR/toman snapshot contract across all domains.

This evidence is a source review at the commit recorded by the audit. It is not proof of production database state or successful tests at a later HEAD.

## 8. Required implementation work packages (not authorized by this document)

1. Order amount decomposition and deterministic line-level discount allocation.
2. Customer receipt contract alignment with full-pay V0.1 semantics and explicit future partial-payment exclusion.
3. Commission assessment migration from opaque total to approved net-merchandise basis, with immutable agreement snapshot and linked corrections.
4. Subscription invoice/ledger persistence and authenticated route integration.
5. AI credit reservation, usage ledger, provider cost ledger and reconciliation contract.
6. Currency snapshot enforcement and IRR/toman conversion contract tests.
7. Cross-domain read-only reconciliation and audit projections.
8. Tenant isolation, RLS/grant verification and negative tests for every new financial table and operation.
9. Iran-specific written legal/accounting sign-off and supplier/invoice-role confirmation.

Each work package requires a separately reviewed technical plan, migration safety review where applicable, tests on exact HEAD and the relevant explicit implementation authorization.

## 9. Acceptance gates

The financial contract is not closed until all are evidenced:
- Exact IRR exponent and integer conversion tests pass.
- All order components reconcile exactly to customer payable total.
- Line discounts and refunds allocate deterministically with no rounding drift.
- Commission basis excludes tax, shipping and other non-merchandise amounts and subtracts allocated discounts/refunds.
- Commission eligibility requires fulfilled status, auditable campaign attribution, full customer-payment receipt and valid accepted agreement snapshot.
- Missing/expired agreement fails closed; no default commission rate.
- Duplicate assessment, payment, refund and provider events cannot duplicate financial effects.
- Posted ledger entries are immutable; corrections are linked and append-only.
- Subscription, AI Usage/Cost and Commission ledgers are separate and independently reconstructable.
- Cross-domain reporting is read-only and reconciles to source ledgers.
- Tenant isolation is proven with runtime-role RLS/grant checks, cross-tenant negative tests and pooled-connection tests.
- Legal/accounting review is recorded for the actual operating entity and transaction flows.
- Exact-HEAD automated tests, migration checks, restore/recovery evidence and independent financial/security review are complete.

## 10. Open inputs — not silently resolved

- Numeric commission rate and store-specific accepted agreement.
- Numeric AI quotas, request/concurrency limits and additional-credit pricing after authorized provider/model cost benchmarks.
- Provider idempotency and reconciliation guarantees.
- Fine-grained subscription retry cadence, trial eligibility, proration and refund terms.
- Legal entity, tax status, statutory invoice issuer/type and Iranian tax treatment.
- Any future partial customer-payment or delegated-invoicing model.

## 11. Approval and authorization boundary

This document is a technical design reconciliation based on already approved policy decisions. It does not change those decisions and does not constitute Founder approval of every technical detail.

**Founder disposition:** PENDING — technical contract review.  
**Implementation authorization:** NOT GRANTED.  
**Financial/customer billing readiness:** NOT READY.  
**Legal/tax readiness:** NOT VERIFIED.  
**Operational activation:** NOT AUTHORIZED.
