# RINOVYX V1 Pilot — Order and Commission Compatibility Audit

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
3. **Make campaign attribution optional.** Remove the non-null campaign requirement from commission eligibility; retain campaign_id only when known for reporting. Add tests for no-campaign and seller-originated orders.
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


## Founder direction addendum — single agent and flat 8% commission

- Follow-on product decision: V1 has exactly one Smart Marketing Agent, centrally operated by RINOVYX and exposed to each seller through a tenant-scoped service. Specialist sales, support, finance, analytics and product agents are out of V1 scope.
- Follow-on commercial decision: V1 pilot commission is a flat 8% (800 bps) on evidenced eligible completed orders recorded through the RINOVYX storefront/order flow, regardless of buyer acquisition source. Sales wholly outside RINOVYX remain outside this calculation.
- The existing source audit findings about order completion evidence, campaign dependency, seller-attested payment, settlement coupling and commission persistence remain valid because those runtime paths have not yet been changed by this addendum.
- The existing commission implementation reads a tenant-level rate. This is structurally closer to a flat rate than category-based selection, but the audit does not establish that 800 bps is currently configured or enforced. A code change and regression tests are still required before this 8% policy is operational.
- The single-agent catalogue and governance contract were updated in follow-on commits. The local orchestrator, other legacy assistant modules and demo UI still require a bounded compatibility pass to ensure they do not expose additional V1 agents.
- Exact-head CI for commit `d6c74dbb33a95850dd49b2170318a0fe2866e2f1` was observed pending (workflow run #5821) at the time of this addendum. Do not describe it as passed until a completed result is fetched.
- No migration execution, production database change, deployment, provider activation, paid spend, public activation or merge was performed.
