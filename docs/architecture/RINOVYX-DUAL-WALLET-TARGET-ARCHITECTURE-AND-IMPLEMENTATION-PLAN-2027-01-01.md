# RINOVYX Dual Wallet — Target Architecture and Implementation Plan

**Status:** DRAFT — architecture proposal and sequencing plan; not an implementation authorization  
**Prepared:** 2027-01-01  
**Baseline:** current `main` at `8daf345e48ca09194e50719efedc57856a30e4d0`  
**Related evidence:** PR #429 dependency map, deprecated/retired register and reducer static review  
**Product authority:** latest founder-approved decisions recorded in the current conversation and reconciled product decisions; older buyer-paid fee/deposit wallet designs do not control this target.

## 1. Purpose and release posture

Define one coherent target for the RINOVYX buyer-credit and seller-receivable system before creating persistence migrations or changing runtime behavior.

This target is deliberately separate from the older buyer-paid platform-fee wallet in PR #365 and the buyer-paid deposit checkout still reachable in current main. It does not authorize:
- Production migration, deployment, merge or public financial activation.
- Bank APIs, payment gateways, automated transfers, cash custody or payout automation.
- Automatic offset/netting between seller commission debt and seller credit-redemption receivable.
- Credit expiry, mixed-tender refund routing, or a seller-redemption settlement method/timing that has not been decided.

The existing PR #428 reducer is a projection prototype only. Its CI passed, but the reducer is not a persistent ledger and its remaining static-review findings must be resolved before reuse.

## 2. Authoritative product and accounting rules

1. **Buyer credit is a RINOVYX-funded non-cash tender.** It is not cash, cannot be withdrawn, cannot be transferred to a bank or another buyer, and is spent only against eligible purchases.
2. **Seller receives the full merchandise sale value.** The buyer pays the cash remainder directly to the seller. The credit-funded portion creates a separate amount payable by RINOVYX to the seller.
3. **Example:** merchandise value after seller discounts is 2,000,000 IRR; buyer applies 200,000 IRR of RINOVYX credit and pays 1,800,000 IRR directly to the seller. The seller's total sale value remains 2,000,000 IRR; RINOVYX records a 200,000 IRR seller redemption receivable/payable obligation.
4. **Commission is a separate seller obligation.** RINOVYX charges a fixed 7% of final merchandise value after discounts, excluding separately stated tax and shipping. It is assessed once at seller acceptance.
5. **Credit is a payment method, not a seller discount.** Applying 200,000 IRR credit does not reduce the merchandise commission basis in the example above. If the final discounted merchandise amount is 2,000,000 IRR, the commission basis remains 2,000,000 IRR.
6. **No automatic netting.** Seller commission debt and seller redemption receivable are separate obligations, statements, events and ledger accounts.
7. **Buyer debt is platform-controlled.** Only RINOVYX can assess buyer debt after independent investigation and a recorded responsibility decision. Sellers cannot create or increase buyer debt.
8. If confirmed buyer debt exceeds usable buyer credit, only new orders are blocked. Account login, wallet/history access, existing orders and support/dispute access remain available.
9. Buyer identity is global to RINOVYX; seller records and seller financial accounts remain tenant-scoped.
10. Future seller-funded benefits require separate source/accounting ownership. They must not be silently mixed with RINOVYX-funded buyer credit.

## 3. Target domain model

### 3.1 Global buyer identity

Canonical owner: `users.id` (global RINOVYX account).

Required buyer identity capabilities:
- A buyer-owned verified mobile contact-point registry, separate from seller OTP/terms acceptance.
- E.164 normalization, encrypted phone storage where operationally needed, keyed HMAC fingerprint for matching/uniqueness, verified timestamp, challenge reference, status and revocation history.
- OTP challenges bound to the authenticated user, phone fingerprint, purpose, expiry and one-time consumption. Provider delivery status is not proof of ownership.
- Account recovery and phone-change flows that invalidate or supersede prior verification as appropriate.
- No account merge based only on matching name, phone text, email or seller-local customer record.

The current main OIDC identity foundation maps external `issuer/subject` identities to an internal user. It does not establish buyer mobile ownership. The seller OTP implementation found on PR #365 is explicitly tenant-scoped to `seller_deposit_terms`; it is not a buyer identity solution.

### 3.2 Guest-order ownership

A public storefront order may begin as a guest order, but it must not acquire buyer-wallet ownership or become subject to buyer debt enforcement until the order is securely linked to a global buyer account.

Target flow:
1. At checkout, capture buyer contact with explicit consent and run a buyer-specific mobile verification challenge.
2. Persist the order's immutable buyer-contact verification evidence and tenant/order identity; do not persist an unverified `buyer_user_id`.
3. When the buyer authenticates or registers, require proof that the account controls the same verified contact point and possession of the order-specific claim credential.
4. Link the order to exactly one global `users.id` through a narrow, idempotent, auditable function.
5. If the phone maps to multiple accounts, was changed/reassigned, or cannot be proven, stop automatic linking and route to a controlled recovery/dispute process.
6. After successful linking, persist an immutable ownership link and expose wallet operations only to that authenticated user.

A seller-local `customers.customer_id`, encrypted contact record, delivery token alone, or seller OTP is not sufficient buyer identity evidence.

### 3.3 Buyer credit wallet

Scope: global buyer account, across all seller tenants.

Conceptual data:
- Wallet account keyed by `buyer_user_id`, currency and lifecycle status.
- Append-only credit ledger with immutable grant, reserve, redeem, release, correction and reversal references.
- Reservation entity with a durable `reservation_id`, buyer, seller tenant, order, amount, quote digest, state, idempotency key and expiry.
- Explicit source discriminator and source reference for every grant.
- Buyer debt assessment and settlement events with unique case/settlement references and RINOVYX reviewer provenance.

Initial currency: IRR with integer minor units (exponent 0). Store money as integer minor units; use `bigint`/bounded decimal strings and `BigInt`, never floating point. User-facing toman conversion is presentation only.

Credit grant source is RINOVYX. The grant must point to an approved RINOVYX decision/campaign/remedy and cannot be duplicated by changing the event ID or idempotency key. Credit expiry is unresolved and must not be implemented until separately decided.

### 3.4 Seller financial accounts

Scope: one seller tenant per account set.

Maintain distinct seller-side projections and source records for:
- **Commission debt:** seller owes RINOVYX 7% of discounted merchandise value, assessed once at seller acceptance.
- **Credit-redemption receivable:** RINOVYX owes the seller the amount of RINOVYX-funded buyer credit captured for that seller's order.
- **Settlements and adjustments:** append-only events tied to a specific receivable/commission item and authorized decision.

The seller redemption receivable is not seller cash in a bank account and is not a seller withdrawal wallet. Until the founder approves the settlement method and timing, model it as a traceable payable/receivable obligation only. Do not create payout automation or a due-date policy.

### 3.5 Platform accounting

A platform-global accounting scope is required; buyer credit spans seller tenants and must not be forced into a single seller's tenant chart of accounts.

Conceptual journal treatment (account labels and exact chart require accounting review):
- RINOVYX-funded grant: debit approved promotion/remedy expense or contra-revenue; credit buyer-credit liability.
- Buyer credit capture: debit buyer-credit liability; credit seller credit-redemption payable.
- Seller redemption settlement, when separately authorized and actually performed: debit seller redemption payable; credit the approved settlement/cash account. This does not imply a bank integration.
- Seller commission assessment: debit seller commission receivable; credit RINOVYX commission revenue.
- Commission reversal/refund: compensating entries linked to the original assessment; never update or delete the original journal.
- Buyer debt assessment: separate buyer receivable and liability/credit application accounting, with independent RINOVYX decision evidence.

Every financial journal batch must balance by currency, have immutable source references, unique idempotency and a durable link to the operational event. Cross-currency netting is not allowed.

## 4. Order and commission integration

### 4.1 Immutable merchandise basis

The order snapshot must distinguish:
- Gross merchandise value.
- Seller-funded discounts and final net merchandise value.
- Tax.
- Shipping.
- Other separately stated charges.
- Currency and exponent.
- Calculation and commission-policy versions.

The commission basis is final net merchandise value after seller discounts, excluding tax and shipping. Buyer credit is tender and must not be subtracted from this basis.

Current main's seller-confirmation path writes a `legacy-subtotal-only-v1` snapshot with discount, tax and shipping set to zero. The existing source does not yet prove a full discount-aware snapshot for new storefront orders. A reviewed order-financial cutover is required before commission assessment.

### 4.2 Seller acceptance as the commission trigger

The authoritative seller acceptance event is the order transition from draft to confirmed, subject to the approved seller authorization and order checks.

At that acceptance boundary, one database transaction must:
1. Lock the tenant/order and validate the immutable financial snapshot.
2. Verify the seller's accepted, current versioned seller-commission terms.
3. Calculate 7% of net merchandise value after discounts, excluding tax and shipping.
4. Insert exactly one commission assessment and balanced platform journal entry.
5. Persist a canonical seller-accepted event and idempotency reference.
6. Commit the order transition and financial evidence atomically.

Unique constraints must enforce one original assessment per tenant/order/policy basis. Retries return the existing assessment; they must not create a second debt. Fulfillment, delivery or seller payment receipt must not be the commission assessment trigger.

The old assessment handler in current main is 410-gated and its internal logic uses fulfillment and seller receipt. Do not simply re-enable it.

### 4.3 Buyer credit reservation and capture

Proposed minimum lifecycle:
- Quote: server computes eligible merchandise/order amount and maximum applicable credit.
- Reserve: buyer-authenticated operation creates a reservation bound to buyer, tenant, order, exact amount and immutable quote digest.
- Resolve: release on cancellation/rejection/expiry of the reservation; capture only at an explicitly approved order event.

**Open founder decision:** the exact capture trigger for buyer credit (for example, seller acceptance versus another explicit event) must be approved before implementation. Seller acceptance is a candidate because it is already the commission trigger, but it is not silently assumed here.

On capture, the same database transaction must debit buyer credit liability, create seller redemption payable and append all matching source events. The seller must never be left with less than the full merchandise sale value because the buyer used RINOVYX credit.

## 5. Refund and exception design — unresolved

Mixed-tender refunds are not fully specified. A purchase may contain:
- Cash paid directly by buyer to seller.
- RINOVYX-funded credit captured and converted into a seller payable.
- A separate seller commission obligation.

Before implementing refund flows, define the legally and commercially correct return routing for each component, including partial return, full return, cancelled-before-acceptance, seller rejection, non-delivery and disputed outcomes. The design must state who returns buyer cash, whether/when credit is restored, how seller payable is reversed, and how the commission is adjusted.

Do not assume a credit restoration, cash refund, seller clawback or commission netting policy. Preserve source events and use compensating entries after an authorized decision. Existing old deposit refund records remain historical and must not be reinterpreted as buyer-credit refunds.

## 6. Buyer debt and enforcement

A buyer debt assessment requires:
- Independent RINOVYX investigation and evidence.
- A platform-controlled case/decision with reviewer identity, reason, policy version and timestamps.
- Unique buyer/case identity and idempotency.
- A bounded, immutable debt amount and explicit treatment of any buyer credit applied to the debt.
- A path for buyer response, review and correction.

Seller-facing endpoints cannot create buyer debt. The seller tenant cannot see or mutate the global buyer debt ledger.

Enforcement is narrowly scoped: when confirmed debt exceeds usable buyer credit, reject new order creation. Do not lock the buyer out of the account, wallet, existing order history, records or case/support path.

## 7. Security, RLS and authorization

- Buyer wallet reads and mutations derive `buyer_user_id` only from a verified authenticated principal and transaction-local `app.user_id`.
- Seller receivable and commission reads/actions require verified tenant membership and transaction-local `app.tenant_id`.
- Platform-global accounting functions use narrow SECURITY DEFINER owners, fixed search paths, minimal grants and explicit actor/permission checks.
- Do not copy PR #365's `BYPASSRLS` wallet executor role without a separate threat model and necessity proof. Prefer non-bypass roles and explicit narrowly scoped functions where feasible.
- RLS must be forced on all wallet and seller financial tables. Application role receives no direct write access to financial evidence.
- Append-only triggers protect ledger/journal events. Corrections are compensating entries.
- Use row locks/advisory locks and unique constraints to prevent concurrent overspend, duplicate assessment, duplicate capture, duplicate settlement and cross-tenant event substitution.
- Never trust client-supplied amounts, buyer IDs, seller IDs, commission rates, policy versions, timestamps or status transitions.

## 8. API and UI surface (target only)

Buyer:
- Private wallet summary and paginated immutable history.
- Quote and reserve eligible credit for an order.
- Confirm/review a credit reservation result.
- View buyer debt and case status without losing account access.
- No withdrawal, transfer, top-up or bank-account action.

Seller:
- Tenant-scoped commission debt and statement history.
- Tenant-scoped credit-redemption receivable history.
- Clear separation of amounts owed to RINOVYX and amounts owed by RINOVYX.
- No payout/withdrawal action until settlement method/timing is approved.

Platform staff:
- Governed credit grant/correction and buyer-debt review.
- Reconciliation and exception views with audit evidence.
- Seller redemption settlement review only after an approved operational policy exists.

No new endpoint should expose buyer personal data across tenants or permit sellers to write global buyer-credit/debt records.

## 9. Migration and implementation sequence

Do not select a migration number yet. Current main contains migration 201, while open stale branches reuse 202–205 for different changes. The applied non-production migration ledger and exact runner state have not been inspected. Reconcile branch lineage before choosing a prefix.

Implementation sequence:

1. **Branch reconciliation:** decide disposition of PR #365's old buyer-fee wallet, PR #379/#381/#397 migration conflicts, PR #420/#421 buyer-paid fee drafts, PR #423 ADR and PR #428 reducer. Rebase only selected, reviewed primitives onto current main.
2. **Identity contract:** design and implement buyer-owned mobile verification, recovery/revocation and secure guest-order linking. Add RLS, OTP, audit and adversarial tests.
3. **Order financial snapshot:** implement discount-aware immutable merchandise/tax/shipping components and migrate the public checkout off the buyer-paid deposit contract.
4. **Seller commission cutover:** version and obtain seller acceptance of the current seller-paid 7% terms; implement assessment exactly once at seller acceptance on net merchandise after discount.
5. **Persistent wallet ledger:** create buyer-global credit accounts, seller-tenant receivable accounts, platform journal accounts, balanced postings, idempotency and append-only evidence.
6. **Credit lifecycle:** implement grant, reserve, release and capture with explicit approved capture trigger; separate RINOVYX source from any future seller source.
7. **Debt workflow:** implement independent RINOVYX review, buyer debt ledger and new-order-only enforcement.
8. **Refund and settlement decisions:** obtain explicit founder decisions on mixed-tender refunds, credit expiry and seller redemption settlement method/timing before coding those operations.
9. **API/UI and operations:** implement buyer/seller/staff views, support/audit workflows, reconciliation, monitoring and runbooks.
10. **Acceptance:** run migration rehearsal, PostgreSQL/RLS, authorization, identity, concurrency, idempotency, order/commission, refund, tenant isolation, browser RTL and exact-head CI tests. Obtain independent security and legal/accounting review before activation.

## 10. Explicit unresolved decisions

The following remain open and must not be inferred by implementation:
1. Exact seller redemption receivable settlement mechanism and timing.
2. Credit expiry and expiry treatment.
3. Mixed-tender refund routing and partial-refund rules.
4. Buyer mobile verification provider, recovery and multiple-contact/number-reassignment policy.
5. Exact buyer-credit capture trigger in the order lifecycle.
6. Commission rounding/allocation details for discounted merchandise totals, if not already established by a controlling accounting decision.
7. Operational authority and evidence requirements for platform staff corrections and buyer debt assessments.

## 11. Definition of done

The dual-wallet system is not complete until:
- Every buyer credit unit has a unique RINOVYX source and immutable grant history.
- Every reservation is uniquely bound to buyer, seller tenant, order and exact amount.
- Every redemption reduces buyer credit and creates an equal seller payable atomically.
- Every seller commission is assessed once at seller acceptance from the correct discounted-merchandise basis.
- Seller commission debt and seller redemption receivable remain separate with no automatic netting.
- Every buyer debt has independent platform decision evidence and seller users cannot create it.
- Verified global buyer identity and secure guest-order linking precede wallet ownership and debt enforcement.
- Every financial event has balanced, per-currency journal evidence, durable idempotency and RLS/authorization proof.
- Refund, settlement and exception behavior is fully specified and tested before enabling those operations.
- Exact-head CI, migration rehearsal, security review and legal/accounting acceptance pass.

**Disposition:** This plan is a design baseline for review, not an instruction to activate financial behavior. No production wallet, bank transfer, payout, payment gateway or live credit operation is authorized by this document.
