# RINOVYX RM10 — Seller Commission Wallet and Cap Implementation Work Package

**Status:** Founder-approved product boundary; technical work package only  
**Date:** 2027-01-02  
**Scope:** RM10 seller commission account, seller-facing display, 2,000,000-toman outstanding cap and new-order-only suspension  
**Related:** PR #429 source/dependency audit; PR #430 seller-only ADR; PR #434 pure cap policy primitive

## 1. Product boundary

RM10 has exactly one wallet: the seller-tenant commission account. It exists only to show and audit the commission the seller owes RINOVYX.

Explicitly out of scope:
- Buyer wallet, buyer credit, buyer balances, grants, reservations, capture or buyer debt.
- Seller credit-redemption receivables or any payable created from buyer credit.
- Cash balance, withdrawal, transfer, redemption or funds custody.
- Automatic debit, bank API, automated payout, automatic netting or buyer-payment verification by RINOVYX.

The seller-facing wallet is a ledger-backed statement view, not a cash wallet.

## 2. Commission contract

- Fixed rate: 7%.
- Trigger: seller acceptance of the agreed order.
- Basis: final merchandise value after seller discount.
- Excluded: separately stated tax and shipping.
- Buyer pays the seller directly. Where applicable, seller acceptance is the seller's own attestation that direct payment has arrived; it is not independent bank verification by RINOVYX.
- Commission assessment and order acceptance must be one atomic, idempotent transaction. A failed financial posting rolls back acceptance.

The current order-confirmation path does not yet satisfy this contract. It still writes \`legacy-subtotal-only-v1\`, has zero discount/tax/shipping evidence, and retains storefront deposit-v1 verification and seller receiving-details gates. Do not wire commission assessment into that route until its contract is replaced and tested.

## 3. Wallet display contract

Seller may view:
- Total commission assessed.
- Total payments verified by RINOVYX.
- Approved adjustments/waivers, each with reason and audit reference.
- Current outstanding commission.
- Per-order commission details and chronological immutable history.
- Remaining headroom to the 2,000,000-toman cap and whether new-order acceptance is active or suspended.

Seller must not see or be offered a withdrawable/cash balance, buyer credit, seller redemption, transfer, netting or self-service "mark paid" action.

A payment submission, if later approved, is not a verified payment. The wallet balance changes only after an authorized RINOVYX verifier records an evidence-backed payment confirmation. Payment method, destination, evidence format, verifier role and partial/duplicate/overpayment handling remain unapproved and are release blockers.

## 4. Outstanding cap and acceptance behavior

The maximum cumulative outstanding commission is **2,000,000 toman = 20,000,000 IRR** per seller tenant and currency.

The cap is applied to the current outstanding commission after verified payments and approved adjustments, not to a daily statement or a settlement batch.

Acceptance decision:
1. Lock the seller's commission account and the target draft order in one transaction.
2. Load trusted immutable final merchandise snapshot and the effective 7% commission policy.
3. Derive the proposed commission and current outstanding balance from authoritative persisted ledger events.
4. If current outstanding is already at/above 20,000,000 IRR, reject acceptance and ensure the seller is in the commission-limit suspension state.
5. If proposed commission would push a below-cap balance above 20,000,000 IRR, reject that order acceptance only and show the seller the remaining headroom. Do not suspend the seller while the actual outstanding balance remains below the cap.
6. If projected balance is below the cap, post commission and accept order atomically.
7. If projected balance equals the cap exactly, post commission and accept that order atomically, then create the active commission-limit suspension in the same transaction. Further new-order acceptance is blocked.

This prevents the ledger from exceeding the approved cap while allowing smaller orders to be accepted if the seller has remaining headroom.

## 5. Narrow suspension contract

The new commission-limit suspension blocks **new order acceptance only**.

Remain accessible:
- Authentication/login and membership management.
- Seller panel and store settings.
- Commission wallet, balance, history and payment instructions once approved.
- Existing orders, order history, order follow-up and permitted fulfillment/cancellation actions.
- Product catalogue and read-only reports.

A dedicated \`order.accept\` permission/operation is required. Do not reuse \`order.update\` as the suspension boundary: it currently represents more than acceptance and is used by the existing order router. Do not reuse the existing generic suspension guard unchanged: \`SUSPENSION_BLOCKED_PERMISSIONS\` currently includes customer, product, order-create/update/cancel, marketing and sales-reply writes.

The existing \`rinovyx_merchant_service_suspensions\` table is linked to a legacy daily settlement statement and includes a minimum suspension period. It is not the correct persistence object for this new cap-triggered suspension. Keep legacy suspension records and behavior separate. A new tenant- and currency-scoped commission-limit suspension record is required, with:
- Triggering order and commission assessment references.
- Outstanding balance and cap snapshot at suspension.
- Created timestamp and reason/policy version.
- Lift timestamp, authorized verifier/payment reference and reason.
- Unique active suspension per seller tenant/currency.
- RLS and application authorization.
- Append-only audit events for warning, suspension and reinstatement.

Reinstatement is allowed only after an authorized RINOVYX operator verifies payment, records the immutable payment event, and the recomputed outstanding balance is below the cap. Login, wallet and history are never blocked by this state.

## 6. Required persistence model (conceptual; no migration number assigned)

The durable seller commission ledger must distinguish at least:
- \`commission_assessed\` — one per accepted order, immutable snapshot/policy/rate/basis provenance.
- \`commission_payment_verified\` — amount, currency, verifier, payment evidence/reference and idempotency key.
- \`commission_adjustment\` / \`commission_waiver\` — separately authorized, reasoned and linked to source obligations.
- \`commission_reversal\` — only under a separately approved cancellation/return/non-performance contract.

Outstanding balance is a deterministic projection of assessments less verified payments and approved balance-reducing events. A seller's claim or payment submission alone must not reduce the balance.

Do not repurpose buyer-deposit tables, buyer-credit tables, seller-redemption tables, old daily settlement statements or migration 121's deposit-era journal as the new commission wallet.

## 7. Required API/UI surface

Target read-only seller endpoint: tenant-authorized \`GET /commission/wallet\`, returning:
- currency and exponent;
- assessed total;
- verified payment total;
- approved adjustments;
- outstanding balance;
- cap, remaining headroom and suspension state;
- per-order immutable commission entries and timestamps.

A seller payment-submission flow and platform verification endpoint are deferred until the payment method and evidence contract are approved. No endpoint may let a seller mark a payment verified or mutate the outstanding balance directly.

The seller UI should label the balance as **کارمزد قابل پرداخت به رینوویکس** / **مانده کارمزد** rather than "cash balance" or "available balance". It should show a clear warning as the cap is approached and a suspension notice at the cap, without hiding account access.

## 8. Technical blockers and required sequence

1. Reconcile main/staging migration lineage before selecting a migration number. The inspected staging lineage diverges from main around migration 132 and later migration files; no new persistent schema change is authorized before reconciliation.
2. Complete the immutable final discounted-merchandise snapshot and policy-version evidence. Current confirmation still uses legacy subtotal-only snapshot.
3. Replace legacy deposit-v1 storefront/confirmation requirements through a versioned checkout and order contract. Do not fabricate deposit receipts or reuse buyer-deposit endpoints.
4. Design and test seller-commission ledger persistence, payment evidence, RLS and deterministic balance projection.
5. Add dedicated \`order.accept\` permission and ensure the new cap suspension blocks only that operation. Preserve legacy suspension enforcement separately.
6. Integrate cap preflight, commission posting, order acceptance and exact-cap suspension atomically/idempotently.
7. Add authorized payment verification and reinstatement only after payment method/evidence/authority decisions are approved.
8. Add tenant isolation, replay, concurrent acceptance, over-cap, exact-cap, partial-payment, audit-failure and rollback tests.
9. Build read-only wallet API/UI from authoritative ledger projections.
10. Complete exact-head CI, migration upgrade/RLS tests and release review before activation.

## 9. Acceptance tests

- No buyer wallet, buyer credit, buyer debt or seller redemption feature is introduced.
- Seller A cannot read or mutate seller B's commission account or suspension.
- Every accepted order has exactly one 7% assessment based on final discounted merchandise net, excluding tax/shipping.
- Commission posting and order acceptance are atomic and idempotent.
- Projected balance below cap is accepted; exact cap is accepted and then suspends further acceptance; above-cap proposal is rejected without exceeding the cap.
- At cap, only \`order.accept\` is blocked. Seller login, panel, wallet/history, existing orders, follow-up and permitted order operations remain available.
- Seller payment submission does not lower outstanding balance; only authorized verified payment does.
- Reinstatement is audited and requires outstanding balance below cap.
- No automatic debit, bank API, payout, cash custody or netting exists.

**Disposition:** This is the implementation contract for the seller-only RM10 commission wallet. It is not permission to activate financial runtime, apply migrations, enable payment collection, merge, deploy or perform real-money operations.
