# RINOVYX Global Buyer Identity and Dual Wallet Architecture
**Status:** Approved product decisions + implementation contract (not yet implemented)
**Date:** 2027-01-01
**Target:** RINOVYX V1 financial core

## 1. Approved decisions

1. A buyer's wallet identity is the buyer's authenticated, global RINOVYX user account. It is not a per-store customer row.
2. A guest checkout must verify the buyer's mobile number and resolve/link the order to the corresponding global RINOVYX account before it can participate in buyer-debt enforcement. A guest must never receive a second independent wallet merely because a store creates a local customer record.
3. Seller and buyer wallets are separate user-facing accounts, backed by one central, auditable financial ledger.
4. Seller commission is **7% of the final merchandise amount after store discounts**, excluding tax and shipping:
   - commission = 0.07 × discounted merchandise total, using the established currency rounding policy.
   - Tax and shipping are excluded.
   - RINOVYX-funded buyer credit is a payment method, not a seller discount; it does not reduce the merchandise price or commission basis. A seller-funded discount does reduce the commission basis.
5. Seller commission debt is created exactly once when the seller accepts the order. It is not deferred until dispatch, delivery, buyer payment, or completion.
6. The seller may not create, edit, or reverse buyer debt. Only RINOVYX may assess buyer responsibility after independent follow-up and evidence review.
7. A buyer whose assessed debt exceeds available buyer credit is blocked from placing new orders until settled. Account login, wallet, order history, evidence, and dispute access remain available.
8. Seller false non-delivery claims: first substantiated deliberate false claim -> final warning; second -> suspend/close account, with evidence, right to respond, and auditable decision.
9. No automatic seller commission reversal for seller non-performance. The sole approved exception is substantiated buyer refusal/non-collection after seller provides reliable preparation and genuine handover-attempt evidence and RINOVYX independently confirms buyer responsibility.
10. Seller debt threshold of IRR 1,000,000 is **not approved** and must not be encoded as a hard policy.
11. RINOVYX-issued buyer credit is funded/owned by RINOVYX, not by the seller. The seller remains entitled to the full merchandise sale amount when such credit is redeemed; the redemption creates a separate amount payable by RINOVYX to the seller.
12. Buyer credit is an internal, non-withdrawable and non-transferable purchasing entitlement. It is not cash, cannot be withdrawn to a bank account, and must never be represented as cash received from the buyer.
13. Seller-funded credits/discounts, if introduced, must have their own source identity, rules and ledger accounts. They must not be mixed with RINOVYX-funded buyer credit.

## 2. Identity model

- Use the global RINOVYX user principal as the canonical buyer identity (buyer_user_id / canonical account ID).
- A store-scoped customer/contact row is a commerce/contact record only; it is not a wallet owner and must not be used as a global debt key.
- Guest checkout: verify normalized mobile ownership, then resolve to an existing account or complete account creation/linking. Enforce uniqueness of verified normalized mobile according to the platform's identity policy. Do not silently merge accounts based only on unverified phone text.
- Persist immutable order identity snapshots and a verified identity-link event so later profile edits do not rewrite historical ownership.
- Keep buyer contact/shipping ciphertext and consent boundaries already present in the repository. Seller access to contact details remains gated by the approved order acceptance/consent workflow.
- Resolve duplicate-account, phone reassignment, account recovery, and conflicting verified identity cases through an explicit support/review process; never auto-merge ambiguous accounts.

## 3. Wallet and ledger model

### User-facing wallets
- Buyer wallet: available RINOVYX-funded credit, assessed debt, net balance, blocked-order status, entries, payments/settlements, and dispute/adjustment history.
- Seller wallet: accrued commission debt, redemption receivables due from RINOVYX for redeemed RINOVYX-funded buyer credit, credits from approved reversals, payments/settlements, net payable balance, and history.
- These are distinct user-facing accounts and permissions, not two views over a single mutable balance field.
- Cash, buyer credit, seller credit, seller commission debt and RINOVYX-to-seller redemption obligations are distinct balance classes. They must not be silently netted or displayed as one undifferentiated balance.

### Central ledger
- Use append-only, double-entry journal transactions with balanced postings.
- Each posting must include immutable event type, currency, amount in minor units, debit/credit account, actor/source, order reference where applicable, idempotency key, effective/recorded timestamps, and auditable metadata.
- Enforce per-currency balancing, unique idempotency keys, referential integrity, and tenant/account authorization.
- Never edit or delete a posted financial event. Correct it with a linked compensating/reversal transaction.
- Reconstruct balances from ledger postings; cached balances are projections only and must be transactionally maintained/reconcilable.
- Distinguish real bank money, internal buyer credit, seller commission debt, seller credit, platform revenue and seller redemption payable. Internal credit must not be represented as cash held by RINOVYX unless actually held.
- Buyer credit grants, reservations, redemption, release, refunds and corrections must retain their funding source and original grant identity. A seller-funded benefit and a RINOVYX-funded benefit cannot be redeemed from the same indistinguishable pool.
- Do not classify RINOVYX-funded credit as revenue, expense or a statutory accounting category solely from this technical contract; chart-of-accounts treatment requires accounting review.

### RINOVYX-funded buyer credit redemption example
For a merchandise price of IRR 2,000,000, with no seller discount, and IRR 200,000 available RINOVYX-funded buyer credit:
- Buyer pays IRR 1,800,000 directly to the seller using the approved seller payment instructions.
- IRR 200,000 of buyer credit is consumed in the buyer's internal wallet.
- Seller's total merchandise entitlement remains IRR 2,000,000: IRR 1,800,000 direct buyer payment plus IRR 200,000 owed by RINOVYX as credit redemption.
- The IRR 200,000 redemption is recorded as a RINOVYX-to-seller obligation, not as buyer cash, not as a seller discount, and not as a second sale.
- Seller commission is calculated independently at 7% of the discounted merchandise amount. In this example the base remains IRR 2,000,000 because RINOVYX credit is a payment method and no seller discount was applied.
- Commission debt and credit-redemption payable are separate obligations. No automatic netting is implied.

This is an internal accounting/obligation model only. It does not authorize an automated bank transfer, payment gateway, custody of buyer funds, or any payout execution.

## 4. Commission assessment at seller acceptance

Within one database transaction:
1. Lock/validate the order and verify it is in an acceptable state and the actor is an authorized seller member for that tenant.
2. Read the immutable order financial snapshot. Compute discounted merchandise total only; exclude tax and shipping.
3. Calculate exactly 7% using the repository's currency precision and rounding policy.
4. Insert one commission assessment with the policy version and exact calculation inputs.
5. Post the corresponding balanced ledger transaction to increase seller commission debt and platform commission receivable/revenue account as appropriate to the accounting policy.
6. Transition the order to accepted and record the actor/time.
7. Enforce idempotency and a unique commission assessment per order/policy event. Repeated accept requests return the existing result and must not create a second debt.
8. Any failure rolls back both state transition and ledger postings.

The assessment must not depend on fulfillment completion, delivery proof, buyer payment receipt, or seller settlement payment. Buyer-credit redemption must not alter the merchandise amount used for commission calculation.

## 5. Buyer responsibility and debt enforcement

- Buyer debt can only be assessed by a privileged RINOVYX review workflow after independent buyer contact and evidence review.
- A seller complaint alone, missing buyer response, or insufficient evidence cannot create debt.
- Store the seller's evidence, contact attempts, buyer response, reviewer identity, decision reason, and timestamps as auditable case records.
- If the buyer is found responsible, post an append-only buyer-debt journal event, consume available buyer credit only according to the approved accounting policy, and record any residual debt.
- When outstanding assessed debt exceeds available buyer credit, reject new order creation/checkout at the server authorization boundary. Do not block login, wallet, prior orders, history, evidence access, or dispute submission.
- Re-check debt and credit in the same transaction as order creation/reservation to prevent concurrent-order races.
- A buyer-credit redemption for an order is distinct from buyer debt assessment. Do not treat ordinary use of credit as debt or as cash settlement of an unrelated debt.

## 6. Approved commission reversal exception

A commission reversal is permitted only when:
- seller submits reliable evidence of preparation and a genuine handover attempt;
- RINOVYX independently contacts the buyer through registered contact channels;
- the buyer's response and seller evidence consistently establish buyer refusal/non-collection;
- an authorized reviewer records a reasoned decision.

If buyer is unreachable or evidence is insufficient, do not reverse the seller commission. Record the review outcome. Reversal is a linked compensating ledger entry; never delete the original assessment.

## 7. Authorization and privacy

- Tenant-scoped seller APIs may read/write only their own seller wallet and relevant orders.
- Sellers cannot access buyer wallet internals or create buyer-debt events.
- Buyer APIs may access only the authenticated buyer's global wallet and orders.
- Privileged RINOVYX review endpoints require explicit staff roles, least privilege, audit logging, and separation from seller permissions.
- Preserve/enforce RLS and tenant context for all tenant-scoped tables. Global buyer wallet tables require explicit authenticated-user ownership policies and must not rely on a store tenant context alone.
- Do not expose buyer identity/contact data to sellers before the approved order acceptance/consent point.

## 8. Migration and compatibility requirements

Before implementation, inspect the exact current definitions and dependencies of migrations 030, 108, 121, 132 and all intervening wallet/ledger/order migrations. Do not reuse a migration number or create a parallel replacement for an existing migration. Add a new forward-only migration after the current highest sequence, with rollback behavior documented as forward repair rather than destructive reversal.

Preserve existing financial records. Do not reinterpret legacy buyer-paid 7% service-fee records as seller commission debt. PRs #420 and #421 must not be merged as-is because their payer and trigger differ from the approved policy.

## 9. Required implementation and test gates

- Global buyer account resolution and verified guest-to-account linking, including duplicate/ambiguous identity cases.
- Seller and buyer wallet account provisioning and permissions.
- Double-entry journal constraints, per-currency balance invariants, append-only protections, and idempotency.
- Buyer credit lifecycle: grant, reserve, redeem, release, refund/reversal and source-separated seller-funded benefits.
- RINOVYX-funded credit redemption creates a seller receivable/payable without claiming buyer cash or changing the merchandise/commission base.
- Commission amount tests: discounts reduce base; tax and shipping excluded; RINOVYX-funded credit does not reduce base; 7% exact; currency rounding; zero/invalid totals; repeated acceptance.
- Atomic acceptance tests: concurrent accepts, failed posting rollback, wrong tenant, unauthorized seller, cancelled/closed order.
- Commission remains assessed when seller later fails to prepare/dispatch/deliver.
- Buyer debt tests: seller cannot create debt; no response/insufficient evidence -> no debt; authorized review -> debt; available credit and residual debt; debt block; unblock after settlement; old account access remains.
- Reversal tests: evidence and independent confirmation required; no response -> no reversal; compensating entry preserves original ledger event.
- Tenant isolation, buyer account isolation, RLS, role boundaries, audit log, and API/UI tests.
- Run repository lint/typecheck/unit/integration/migration/CI workflows. Do not mark complete until actual successful results are observed.

## 10. Verified implementation dependencies from the current main source

The following are source-audit findings, not assumptions:

- The global identity foundation has `public.users` and immutable external identity records keyed by OIDC issuer/subject (migration 004 and related identity migrations).
- The current tenant-scoped order model exposes `customer_id` and does not persist a canonical `buyer_user_id` on the order. The inspected `src/api/rinovyx-order-router.ts` creates seller-panel orders with a tenant-local customer reference.
- Repository code search did not find an implemented buyer-owned verified-mobile registry or buyer OTP verification/linking workflow. The phone/OTP evidence in migration 108 belongs to seller deposit-terms acceptance and must not be reused as proof of buyer identity.
- Consequently, global buyer credit can be modelled and its pure projection tested, but it must not be exposed for guest checkout or order redemption until buyer identity verification/linking and immutable order-to-user binding are implemented and security-tested.
- The existing migration 121 double-entry journal is tenant- and order-scoped, with deposit/delivery-era operations. It cannot be treated as the global buyer wallet ledger. New wallet persistence must be additive and separately authorized.
- Migration 132 explicitly retires delivery-triggered commission settlement. The new seller-acceptance commission assessment must not reactivate those old triggers.

This dependency gate is mandatory. Do not infer buyer identity from a store-local customer ID, typed phone number, seller assertion, or the old seller-terms OTP evidence.

## 11. Explicitly unresolved (do not invent)

- Seller debt threshold and payment cadence.
- Operational settlement method, evidence and timing for the RINOVYX-to-seller amount created by buyer-credit redemption. No automatic payout or cash transfer is authorized.
- Buyer-credit expiry policy and treatment of expired credit.
- Refund routing when an order paid partly with buyer credit is refunded; preserve the original funding source and do not assume cash refund of non-withdrawable credit.
- Final currency rounding convention if not already established in the shared money utility.
- Identity conflict and account recovery operational policy beyond the fail-safe rules above.
- Staff review SLA and evidence retention schedule.

**Implementation status:** This file records approved product rules and a target technical contract. It is not evidence that migrations, APIs, UI, or tests have been implemented.
