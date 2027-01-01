# RINOVYX Dual Wallet — Target Architecture

**Status:** DRAFT — target architecture; not an implementation or financial activation authorization  
**Date:** 2027-01-01  
**Baseline:** current `main` at `8daf345e48ca09194e50719efedc57856a30e4d0`  
**Detailed source audit and persistence plan:** PR #429 — https://github.com/hamidyaghobi70-beep/infinyx/pull/429

## 1. Architectural decision

RINOVYX must model three separate financial positions:

1. **Buyer-global RINOVYX credit:** a non-cash balance funded by RINOVYX, spendable only against eligible purchases, not withdrawable or transferable to a bank.
2. **Seller-tenant commission debt:** the seller's 7% commission obligation to RINOVYX, assessed once at seller acceptance on final discounted merchandise value, excluding separately stated tax and shipping.
3. **Seller-tenant credit-redemption receivable:** the amount RINOVYX owes a seller when RINOVYX-funded buyer credit is captured as part of the purchase price.

These positions are not one balance and must never be silently netted.

## 2. Money-flow invariant

For a 2,000,000 IRR merchandise total after seller discounts:
- Buyer applies 200,000 IRR of RINOVYX credit.
- Buyer pays the remaining 1,800,000 IRR directly to the seller.
- Seller's full sale value remains 2,000,000 IRR.
- RINOVYX records a separate 200,000 IRR payable to the seller for the redeemed credit.
- Seller commission is separately 7% of 2,000,000 IRR = 140,000 IRR, assuming no separately stated tax or shipping in the basis.

The credit is a payment method, not a seller discount. It does not reduce the merchandise commission basis. Seller commission debt and seller redemption receivable remain separate obligations.

## 3. Account ownership and isolation

### Buyer-global scope
- Canonical identity: internal `users.id` from a verified authenticated principal.
- One buyer wallet per buyer/currency, shared across seller tenants.
- Buyer can read only their own wallet and debt/case history.
- Seller-local `customers.customer_id` is not a global buyer identity.

### Seller-tenant scope
- Seller financial accounts are keyed by tenant and currency.
- Seller can read only their own commission debt and redemption receivable.
- Seller cannot create buyer credit or buyer debt and cannot inspect another seller's or buyer's global wallet.

### Platform scope
- RINOVYX owns grant, credit-liability, commission-revenue, seller-redemption-payable and buyer-debt accounting.
- Platform-global accounts are separate from tenant-only ledgers.
- All postings are immutable, source-referenced, idempotent and balanced by currency.

## 4. Accounting lifecycle

Conceptual postings, subject to final accounting approval:

| Event | Accounting intent |
|---|---|
| RINOVYX grants buyer credit | Recognize the approved platform-funded grant cost and buyer-credit liability |
| Buyer reserves credit | Encumber available credit; no seller payable yet |
| Reservation released | Return unredeemed amount to available buyer credit |
| Buyer credit captured at seller acceptance | Reduce buyer-credit liability and create an equal seller-redemption payable in the same atomic acceptance transaction |
| Seller commission assessed at the same seller-acceptance transaction | Create separate seller commission receivable and RINOVYX commission revenue; keep it independent from buyer-credit and seller-redemption entries |
| Seller redemption settled | Clear seller-redemption payable only after separately authorized, evidenced settlement |
| Commission reversal | Compensating entry linked to original assessment; never rewrite the original journal |

No automatic offset between commission debt and redemption payable is allowed. No payout automation or bank integration is part of this architecture.

## 5. Identity and guest checkout

- Existing OIDC `issuer/subject` mapping identifies an internal account, but does not prove buyer mobile ownership.
- A buyer-owned verified mobile registry and buyer-specific OTP challenge are required before guest-order ownership is linked to a global account.
- A guest order must be linked through explicit proof of the same verified contact point plus an order-specific claim credential.
- Ambiguous or conflicting identities fail closed and require controlled recovery; no auto-merge based on names, phone text or seller CRM records.
- Seller OTP evidence and seller terms acceptance are not buyer identity proof.
- The order must retain an immutable global buyer binding after successful claim, separate from tenant-local customer records.

## 6. Order and commission integration

- Persist a complete immutable order snapshot with gross merchandise, seller discount, final net merchandise, tax, shipping, currency/exponent and calculation version.
- Commission basis is final net merchandise after seller discounts; exclude tax and shipping. Buyer credit is tender and is not subtracted from the commission basis.
- Seller acceptance is the approved trigger for both buyer-credit capture and seller commission assessment. The buyer must first confirm the final server-generated quote and explicitly authorize the stated credit amount; the seller then accepts that exact order snapshot. At seller acceptance, reserved buyer credit is consumed exactly once, an equal seller-redemption payable is created, and the seller's 7% commission receivable/revenue is assessed from the immutable final discounted-merchandise basis. These postings and the order transition must commit in one database transaction or none may commit. Buyer credit is tender, not a discount, and does not reduce the commission basis.
- Fulfillment, delivery confirmation and seller payment receipt are not commission triggers.
- Before seller acceptance, buyer credit is reserved against the server-generated quote and remains releasable. If the seller rejects or the offer expires before acceptance, release the reservation without consuming credit. On seller acceptance, capture no more than the exact reservation and create the equal seller-redemption payable atomically. Duplicate acceptance requests must be idempotent and must not capture or assess commission twice.
- Buyer-credit capture and seller commission assessment are distinct ledger events with distinct accounts and amounts, but share seller acceptance as their approved trigger. They must not be collapsed into one balance or automatically netted.
- Rejected/cancelled orders, post-acceptance cancellation, seller non-performance, returns and disputes require explicitly approved release/reversal semantics. No automatic reservation release, captured-credit reversal or refund behavior is defined here; the detailed refund/reversal policy remains unresolved.

## 7. Source and currency separation

- Current grants are RINOVYX-funded and require a unique immutable source reference.
- Future seller-funded credits/benefits must use a distinct source and account domain; do not add them to the RINOVYX grant pool.
- Store money as integer minor units with a currency code and exponent. No floating-point amounts or implicit currency conversion.
- IRR is the current V1 currency target; toman display conversion is presentation only.
- Every journal batch must balance per currency. Cross-currency netting is prohibited.

## 8. Security and persistence

- Use append-only journal/event evidence with database-enforced idempotency, uniqueness and concurrency controls.
- RLS must distinguish global buyer ownership, seller tenant ownership and platform staff authority.
- Buyer identity is derived from trusted principal/session context, never request JSON.
- Cross-party redemption must be one atomic transaction that validates buyer, tenant, order, reservation, currency and amount, then posts buyer-credit reduction and seller payable together.
- Use least-privilege database functions and fixed search paths. Do not copy the older PR #365 wallet executor's `BYPASSRLS` role without a separate threat model and explicit necessity.
- A pure reducer is only a rebuildable projection. It is not a ledger or a substitute for balanced database postings.

## 9. Explicitly unresolved — do not infer

1. Seller redemption receivable settlement method and timing. A seller settlement cap of 2,000,000 toman (20,000,000 IRR) is approved, but whether it applies per settlement or to total outstanding/eligible receivable remains unresolved. Do not enforce either interpretation or promise payout timing until scope and settlement method are confirmed.
2. Buyer credit expiry and expiry treatment.
3. Mixed-tender refund routing, including partial returns.
4. Buyer mobile verification provider, account recovery, multiple contact points and number-reassignment disputes.
5. Buyer-credit capture trigger is approved: capture occurs exactly when the seller accepts the buyer-confirmed order/quote. The buyer must have authorized the exact credit amount before seller acceptance. Capture, seller redemption payable creation, commission assessment and order acceptance must be atomic and idempotent.
6. Post-acceptance cancellation, seller non-performance, returns, disputes and their release/reversal/refund evidence.
7. Detailed commission rounding/allocation for discounted totals, if no controlling accounting decision exists.
8. Buyer-debt evidence, appeal, settlement and write-off accounting. The approved order gate compares independently confirmed debt with usable buyer credit; debt assessment itself must leave buyer credit unchanged. Automatic application/seizure of purchase credit to settle debt is not approved.

No migration or API should implement behavior that depends on one of these unresolved decisions until it is explicitly approved.

## 10. Current-main blockers

- Current main imports historical buyer-paid V6 policy constants, but `GET /commission/policy` and `POST /commission/policy/accept` are blocked by HTTP 410 middleware. Separately, the public storefront still renders buyer-paid 7% / seller 93% copy and accepts legacy deposit-v1 order intents, returning `payment_not_enabled` while instructing buyers not to transfer money; draft orders and deposit snapshots can still be created. The deposit-declaration endpoint has no in-repo storefront-browser caller.
- Legacy seller commission assessment/remittance routes and the seller payment-receipt writer are 410-gated. Buyer receipt-evidence, receipt-confirmation and buyer-token status routes are 404-gated before storage/database access, and their legacy database functions are revoked from runtime roles. Seller confirmation still requires `deposit_verified` for orders with a legacy deposit snapshot, while seller payment instructions are returned only after confirmation; the ordinary storefront flow therefore is not an end-to-end payment journey. The approved seller-paid commission-at-acceptance path is not implemented.
- The active seller-confirmation path still writes a `legacy-subtotal-only-v1` snapshot with zero discount/tax/shipping fields.
- No buyer-owned verified-mobile registry or secure guest-order linking flow has been established.
- PR #365's unmerged wallet is a buyer-platform-fee credit model, not this merchandise-purchase credit / seller-receivable model.
- Open PRs reuse migration prefixes 082, 132, 133, 134, 201, 202, 203, 204 and 205 across divergent branches. No next migration number is selected.

These blockers and source evidence are documented in PR #429. They must be reconciled before persistence implementation.

## 11. Definition of done

The architecture is not implemented until:
- Every credit grant has a unique RINOVYX source and immutable audit history.
- Every reservation is uniquely bound to buyer, seller tenant and order.
- Every captured credit amount is consumed exactly at seller acceptance and creates an equal seller payable atomically; the same acceptance transaction assesses seller commission separately.
- Every commission is assessed once at seller acceptance from the correct discounted-merchandise basis.
- Commission debt and redemption payable remain separate, with no automatic netting.
- Buyer debt can be created only by an authorized RINOVYX review process. Debt assessment must preserve buyer credit; compare debt with usable credit only for the narrow new-order eligibility gate. No automatic credit-to-debt application.
- Verified global buyer identity and guest-order linking precede wallet ownership/enforcement.
- Every financial operation has balanced per-currency journal evidence, idempotency, RLS and authorization proof.
- Refund, expiry and seller settlement behavior is fully specified and tested before enabling those operations.

**Disposition:** Keep this ADR draft. It does not authorize a schema migration, merge, deployment, payment, payout or live wallet operation.
