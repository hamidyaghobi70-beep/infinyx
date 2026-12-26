# RINOVYX V1 Pilot — Order and Commission Compatibility Audit

> **SUPERSEDED — historical reference only (2026-12-23).** This document describes the retired seller-paid commission / receivable / statement / settlement / suspension / dispute / adjustment model. It is not an active V1 product or implementation contract. The controlling model is the buyer-paid 7% platform deposit, recognized as RINOVYX revenue only after actual receipt is verified and `deposit_verified` is committed; the seller independently receives the remaining 93% directly from the buyer. Current finance operations are buyer-deposit verification and separately authorized platform-share refunds/revenue reversals. Do not revive the seller-remittance model from this historical document. See `docs/RINOVYX-V1-ENGINEERING-HANDOFF.md` and `docs/finance/RINOVYX-AUTOMATED-ACCOUNTING-AND-SETTLEMENT-DESIGN-001.md`.


> **HISTORICAL AUDIT — SUPERSEDED PAYMENT MODEL (2026-12-20).** This audit describes the earlier direct-settlement/seller-remittance model. Use the current deposit contract and order-deposit flow for V1; do not treat the old audit's commission assessment or payment evidence paths as operative.


- Status: ENGINEERING AUDIT — DRAFT, NOT A PRODUCTION CONTRACT
- Reviewed branch: `integration/rinovyx-v1-pilot-product-and-agent-20261212`
- Reviewed PR: #201
- Reviewed head: `89d21312a646acfca210a7319c8ce3d76a8179d5`
- Scope: existing order, commission, payment-evidence, product schema, settlement and subscription boundaries.
- Safety: no database migration was run; no production data, deployment, payment provider or financial operation was changed.

## Executive finding

The current implementation is a private merchant order and daily commission-settlement MVP. It is not yet compatible with the newer V1 pilot model (free seller panel/storefront/controlled marketing agent, seller-direct payment and fulfillment, and commission on every eligible order recorded through the RINOVYX storefront regardless of acquisition attribution).

The safest next step is a forward-only compatibility slice in the existing draft PR. Do not delete legacy settlement, dispute, subscription or ledger structures. Keep them dormant/out of the V1 storefront path until a separately reviewed migration and runtime cutover is justified.

## Verified incompatibilities

### 1. Commission eligibility is campaign-dependent

- `src/api/rinovyx-order-router.ts` copies `customers.campaign_id` to `orders.campaign_id` when an order is created or its customer is changed.
- `src/api/rinovyx-commission-router.ts` rejects assessment unless the order is fulfilled, has `fulfilled_at`, **has a non-null campaign_id**, and has a financial snapshot/calculation version.
- Therefore a seller-originated order or direct storefront order without a campaign cannot currently be assessed, even though the new pilot rule says every eligible order recorded in the storefront is commissionable.
- Campaign attribution should remain optional analytics metadata, never a commission eligibility condition.

### 2. Payment evidence is seller attestation, not bank verification

- `POST /store/orders/:orderId/payment-receipt` records a seller assertion that the full customer payment was received.
- The receipt is immutable and idempotent; it is not bank verification.
- Commission assessment requires this persisted receipt and checks it against the financial snapshot.
- The endpoint also creates a dormant 24-hour suspension outbox job. No worker is started by this insert, but this is legacy settlement coupling that should not be part of the new pilot flow.
- V1 must not describe a seller assertion or uploaded receipt image as independently verified bank evidence. Keep payment status explicitly reported/unverified unless a trustworthy external evidence source is added later.

### 3. Commission rates are flat per tenant, not category-based

- The commission router reads the latest effective `rate_bps` from `rinovyx_store_commission_rate_rules`.
- The current rule table is one rate per tenant/version; it does not select a rate by product category.
- The current `products` table created in migration 023 has no category field.
- The order item snapshot stores product name, SKU, quantity, price and currency, but no category or commission-rate snapshot.
- Category rates therefore cannot be safely implemented by merely changing the percentage lookup. Category identity and the applied rate/version must be captured immutably for each order item or order at confirmation.

### 4. Existing order lifecycle is too small for the pilot's commercial states

- Migration 026 and the order router use `draft -> confirmed -> fulfilled`, with cancellation from draft/confirmed.
- The lifecycle has no native shipped, buyer-received, returned, refunded or disputed order state.
- Existing dispute tables apply to commission assessments/statements; they are not a complete buyer/seller order-return workflow.
- A fulfilled order alone must not be treated as proof of completed sale where delivery, return or refund evidence is still outstanding.

### 5. Financial snapshots need careful reuse

- Migration 047 introduces immutable order financial snapshots.
- The order router currently creates a `legacy-subtotal-only-v1` snapshot at confirmation.
- The OFG-02 calculation code supports evidence-backed discount/tax/shipping/other-charge handling, but the older legacy path must not silently imply those components are known to be zero.
- The previously approved fail-closed rule remains: unknown financial components are unknown, not zero. Commission basis must use evidenced net merchandise only, excluding shipping and separately stated tax/charges. If the required basis cannot be established, no completed commission assessment is created.

### 6. Settlement and subscription code are legacy commercial paths

- Migration 030 and the commission router implement daily statements, merchant payment submissions, verification, ledger and suspension concepts.
- The current product pilot instead uses seller-direct payment and does not put RINOVYX in custody of customer or seller funds. Daily collection/verification/suspension must not be carried into the pilot merely because the tables and routes exist.
- The pricing/quota policy still describes paid subscription tiers. The new pilot brief says no monthly subscription during the pilot. This should be enforced as a pilot entitlement/configuration boundary, not by deleting billing code or historical records.

## Recommended minimal implementation sequence

1. **Preserve legacy records and contracts.** Do not drop or rewrite migrations 026–049, financial ledgers, disputes or subscription history. All corrective schema work must be additive and forward-only.
2. **Add explicit storefront order origin.** Record that the order was created through the RINOVYX storefront, with tenant isolation and an immutable origin/source snapshot. Do not infer storefront origin from a marketing campaign.
4. **Add product category and immutable category/rate snapshots.** Define a controlled category identifier on products; at order confirmation, snapshot category, rate basis points and policy version for each line. Reject missing/unsupported category or missing approved rate; never re-rate historical orders.
5. **Define evidence-based completion.** Keep seller payment report marked unverified. Introduce explicit fulfillment/delivery and buyer receipt/return evidence states before treating an order as completed for commission. Do not add automatic bank-verification claims.
6. **Calculate commission only from proven net merchandise.** Use the immutable financial item allocations; exclude shipping and separately stated tax/charges. Do not calculate if discounts/required components are unknown or conflicted. Handle partial returns through linked adjustments without rewriting original assessments.
7. **Decouple pilot from daily settlement/suspension.** Do not enqueue or execute legacy 24-hour suspension work for V1 pilot orders. Keep commission payable/receivable reporting separate from payment custody or bank settlement until the commercial collection mechanism is explicitly designed and approved.
8. **Enforce free pilot entitlements.** Disable subscription checkout/paid-plan enforcement for pilot tenants through a clear pilot entitlement, while preserving subscription modules for future use.
9. **Test before any cutover.** Add API, persistence, migration, tenant-isolation and idempotency tests for all above. Run full CI on the exact new PR head. Do not apply migrations to any live database.

## Required acceptance cases

- Storefront order with no campaign is commission-eligible after the same completion evidence as any other order.
- Seller-originated order recorded in the storefront is commission-eligible; a sale never recorded in RINOVYX is outside commission calculation.
- Marketing-agent attribution is optional and cannot change eligibility or the agreed rate.
- A category-specific rate is snapshotted and cannot change when product category or policy changes later.
- Missing category/rate or unknown financial evidence fails closed.
- Seller payment assertion remains visibly unverified; no bank-verification claim is emitted.
- Cancelled, unpaid, undelivered, fully refunded or actively disputed orders do not become completed commission.
- Partial returns create auditable linked adjustments; original assessment and ledger history remain immutable.
- Cross-tenant reads/writes remain blocked by forced RLS and authorization checks.
- V1 pilot tenants are not forced into paid subscriptions or legacy daily settlement/suspension.

## Verification

- CI for the reviewed PR head `89d21312a646acfca210a7319c8ce3d76a8179d5`: completed successfully (workflow run #5818).
- This is baseline CI only. It does not test the compatibility changes described here because those changes have not yet been implemented.
- No code, schema, migration execution, deployment, merge or financial operation was changed as part of this audit.


## Founder direction addendum — one Smart Marketing Agent and category commissions

- V1 has exactly one Smart Marketing Agent, centrally operated by RINOVYX and exposed to each seller through a tenant-scoped service. Specialist agents are not part of the V1 product experience.
- The commercial model is category-based, not a flat 8% rate. The restored pilot working schedule is: jewelry/accessories 10%; apparel/bags/shoes 10%; decor/handicrafts/art 10%; cosmetics/personal care 8%; home/kitchen/ordinary household goods 8%; furniture/large household appliances 6%; toys/children 8%; books/stationery/cultural products 6%; food/home-made food 4% (Founder correction); tools/equipment/parts 7%; mobile/computers/electronics 5%.
- The 8% figure is only a portfolio-level weighted-average revenue target across the actual category mix. It is not an individual order rate and must not be configured as a universal tenant or platform rate.
- Commission should scale with the actual eligible merchandise amount: evidenced net unit price multiplied by quantity, less item discounts, then multiplied by the immutable category rate. Separately stated shipping and tax are excluded. Unknown financial components remain pending, not zero.
- The category and applied rate/version must be snapshotted with each order line. Missing category/rate or financial evidence must fail closed. No retroactive repricing.
- The existing runtime still reads a tenant-level rate and the current product schema/order snapshots do not yet capture category and applied rate. Therefore the category schedule is a product-policy decision, **not implemented in runtime**.
- Remaining compatibility findings: storefront-origin evidence, seller-attested (not independently bank-verified) payment evidence, incomplete buyer delivery/return lifecycle, legacy settlement coupling, and paid subscription enforcement. Campaign attribution is no longer an eligibility requirement.
- The single-agent catalogue and governance contract are updated. Legacy analytics, seller-reply and follow-up endpoints have been decoupled from the V1 marketing orchestrator and call their deterministic domain utilities directly. They remain legacy utility endpoints and are not surfaced as separate agents in the V1 demo.
- CI for the reviewed head `8b7f9464c56ce52c7cf83a6da13ace6f307a8b43` failed. Type checking fails in the analytics, follow-up and sales-assistant routers and in the local marketing orchestrator. PostgreSQL integration also fails because the marketing integration test still calls the removed `/marketing/agent/plan` endpoint and expects the old plan response. Exact-head CI must pass before this PR is considered merge-ready.
- No migration execution, production database change, deployment, provider activation, paid spend, public activation or merge was performed.

