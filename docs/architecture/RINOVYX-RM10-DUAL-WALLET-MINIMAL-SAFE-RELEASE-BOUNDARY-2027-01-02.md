# RINOVYX RM10 Dual-Wallet — Minimal Safe Release Boundary

**Status:** Engineering scope proposal — not a financial activation authorization  
**Date:** 2027-01-02  
**Baseline:** current `main` at `8daf345e48ca09194e50719efedc57856a30e4d0`  
**Related:** PR #428 (projection only), PR #429 (source/dependency audit), PR #430 (target ADR)

## 1. Objective

Deliver the smallest wallet capability that can be operated safely in the RM10 pilot. RINOVYX is a marketplace and growth platform, not a payment processor, bank, escrow provider or seller-funds custodian.

The design must minimize operational responsibilities while preserving accurate, auditable financial records. A smaller release scope is preferable to enabling a financial event whose funding, settlement or reversal path is unresolved.

## 2. Confirmed product invariants

- Buyer credit is funded by RINOVYX, non-cash, non-withdrawable and non-transferable.
- Buyer credit is tender, not a seller discount.
- Buyer credit is reserved only against an exact server-generated final quote after the buyer explicitly authorizes the exact credit amount.
- Reservation is not consumption.
- Seller acceptance is the approved capture trigger. Before acceptance, rejection or offer expiry releases the reservation without consumption.
- At seller acceptance, buyer-credit capture, equal seller-redemption payable creation, separate seller commission assessment and the order-state transition must be atomic and idempotent.
- Seller commission is 7% of final discounted merchandise value; tax and shipping are excluded. Buyer credit does not reduce the commission basis.
- Buyer pays the remaining amount directly to the seller. Seller independently checks their own account and attests to receipt by accepting the order. RINOVYX does not verify the bank transfer.
- Buyer credit, seller commission debt and seller redemption payable are separate positions. No automatic netting.
- No payment gateway, bank API, RINOVYX custody of buyer merchandise funds or automated payout is authorized.
- The approved seller settlement cap amount is 2,000,000 toman (20,000,000 IRR); its scope is unresolved and must not be enforced yet.

## 3. Smallest safe pilot boundary

### 3.1 Included in the target design

1. RINOVYX-authorized credit grants with immutable source and approval references.
2. A server-generated, immutable order quote containing the exact merchandise amount after discount, separately identified tax/shipping, currency/exponent and calculation version.
3. Explicit buyer authorization bound to that exact quote and credit amount.
4. A reservation bound to buyer + seller tenant + order + quote; no balance is consumed at reservation time.
5. A single seller-acceptance transaction that:
   - revalidates the exact quote, buyer authorization, reservation, order and tenant;
   - consumes the reserved buyer credit once;
   - records the equal seller-redemption payable;
   - separately assesses the 7% seller commission from trusted final discounted-merchandise evidence;
   - changes the order to accepted;
   - records immutable source/idempotency evidence.
6. Read-only buyer and seller views of their own separate positions and transaction history, after the persistence and authorization model is proven.

### 3.2 Explicitly excluded from the first wallet release

- Buyer-debt creation, adjudication, collection or credit seizure.
- Guest-order claim/linking into a global buyer wallet.
- Seller-funded credits or benefits.
- Credit expiry.
- Post-acceptance cancellation, partial/full returns and mixed-tender refunds.
- Automated seller payout, bank integration, bank reconciliation or receipt upload/review by RINOVYX.
- Automatic netting between commission debt and seller redemption payable.
- Seller settlement execution until its method, timing, evidence and approval responsibilities are explicitly approved.
- Any delivery deadline, delivery confirmation or delivery-based commission trigger.

These exclusions are release boundaries, not permission to delete historical implementations or data. Existing buyer-debt policy and historical financial records remain separate and must not be silently rewritten.

## 4. Mandatory release blockers

### B1 — Seller redemption settlement

Capturing buyer credit creates a real payable from RINOVYX to the seller. A payable must not be activated unless the seller-facing settlement method, timing, evidence, approval owner and operational responsibility are defined.

A manual transfer is still a financial operation; describing it as manual does not remove the need for a controlled process. Until this is approved, do not permit redeemable buyer credit to be captured on live orders. A read-only or non-redeemable balance may be developed only if clearly labelled and incapable of being applied to an order.

### B2 — Order and quote authority

Current main's seller-confirmation path creates `legacy-subtotal-only-v1` snapshots with zero discount, tax and shipping. For storefront orders with a legacy deposit snapshot, the same confirmation path still requires a `deposit_verified` event; it also requires seller receiving details and `confirmSubtotalOnly: true`. The public storefront still creates legacy deposit-v1 order intents while returning `payment_not_enabled`. These are old-flow cutover blockers, not evidence of the approved direct-to-seller quote or commission basis.

Do not attach wallet capture to the current confirmation route. First implement and test a versioned quote/acceptance contract while preserving historical snapshots.

### B3 — Buyer identity

The active order model uses tenant-local customer identity and does not yet prove immutable buyer ownership through global `users.id`. Do not infer a global buyer from a customer row or phone text. Guest-order wallet use remains disabled until a verified, auditable linking contract exists.

A signed-in-only wallet path may be considered as a narrower pilot option, but it is a product/release restriction that must be confirmed before customer-facing activation.

### B4 — Commission provenance

The current legacy commission validator requires a full buyer-to-seller payment receipt and current assessment logic is not the approved seller-acceptance flow. Do not fabricate a receipt or reuse the old commission endpoint. The 7% assessment needs trusted, immutable final discounted-merchandise evidence and a versioned policy.

### B5 — Migration lineage and historical journal

Migration 121 is a tenant/order/deposit-era journal, not a global buyer wallet or cross-tenant seller-redemption ledger. Conflicting migration prefixes and divergent branch histories are documented in PR #429. Do not repurpose migration 121, reuse old wallet migrations, or choose a new migration number until the full applied/staging lineage and runner are reconciled.

## 5. Recommended implementation sequence

1. **Close the contract:** confirm settlement method/timing and cap scope; decide whether the first live wallet path excludes guest orders.
2. **Finish source map:** inspect active order, storefront, quote, identity, commission, journal, RLS and migration-runner call graphs. Record each legacy dependency and its safe replacement.
3. **Build quote authority:** create a server-owned immutable final quote and buyer authorization evidence. Do not activate redemption yet.
4. **Build persistence in isolation:** separate buyer-global and seller-tenant accounts, append-only balanced journal, reservation state, unique idempotency keys and adversarial RLS/concurrency tests. No live order route integration until gates pass.
5. **Integrate acceptance:** one transaction for order acceptance, buyer-credit capture, equal seller payable and separate commission assessment.
6. **Add read-only views:** buyer sees own credit and history; seller sees own commission debt and redemption receivable separately. No payout controls.
7. **Activate only after release review:** exact-head CI, PostgreSQL upgrade/RLS tests, financial reconciliation, operational runbook and founder approval.

## 6. RM10 acceptance tests

- A buyer cannot spend more than available credit.
- A reservation is bound to exactly one buyer, seller tenant, order and quote.
- Buyer authorization for one quote cannot be replayed against a changed quote or amount.
- Repeated seller acceptance cannot duplicate capture, payable or commission.
- Failure of any posting rolls back the order transition and every financial posting.
- Seller rejection/offer expiry before acceptance releases the reservation without consumption.
- Captured credit creates a seller payable of exactly the same amount.
- Commission is independently calculated as 7% of final discounted merchandise value, excluding tax/shipping and without subtracting buyer credit.
- Seller A cannot read seller B's financial positions; buyer A cannot read buyer B's wallet.
- No balance view nets commission debt against redemption payable.
- No live redemption is enabled while the seller settlement path is undefined.

## 7. Decision record

This document deliberately does **not** resolve:
- seller redemption settlement method or timing;
- whether the 2,000,000-toman cap is per settlement or total outstanding/eligible receivable;
- buyer credit expiry;
- post-acceptance refund/reversal policy;
- buyer mobile verification and guest linking;
- commission minor-unit rounding/accounting recognition.

No developer should fill these gaps by assumption. The smallest safe outcome is to keep those operations disabled until the relevant decision and evidence contract are approved.

**Disposition:** Scope proposal only. No runtime code, API, schema, migration, database data, payment, payout, merge or deployment is changed by this document.
