# RINOVYX RM10 — Seller Commission Wallet and Suspension Boundary

**Status:** Founder-directed scope update — design only; not financial activation authorization  
**Date:** 2027-01-02  
**Supersedes:** The buyer-credit and seller-redemption portions of the earlier dual-wallet proposal.

## 1. Decision

The buyer wallet is removed from the current RM10 scope. Do not design, implement, migrate, expose, or activate buyer credit, buyer balance, buyer reservations, buyer-credit capture, buyer debt, or buyer-to-seller redemption payable in this release.

The only wallet in scope is the **seller commission wallet**, representing the seller's commission obligation to RINOVYX. RINOVYX remains a marketplace platform, not a payment processor, escrow provider, bank, or custodian of buyer merchandise funds.

## 2. Seller commission wallet contract

- Each seller has an isolated, tenant-scoped commission account.
- The wallet records commission obligations owed by that seller to RINOVYX.
- The commission is assessed once when the seller accepts the order, after the buyer and seller have agreed the final order and the seller has independently checked any direct payment due to them.
- Rate: 7% of the final merchandise amount after seller discounts.
- Separately stated tax and shipping are excluded from the commission basis.
- Buyer payment is made directly to the seller, outside RINOVYX. Seller acceptance is the seller's own attestation of receipt where direct payment applies; RINOVYX does not verify the bank transfer.
- The wallet is a commission account, not a cash wallet. It does not hold seller funds, buyer funds, buyer credit, or a withdrawable balance.
- Seller sees assessed commission, paid/settled commission (only when supported by an approved payment-recording flow), outstanding commission, and an immutable transaction history.
- RINOVYX may record a seller commission payment only with an approved, auditable payment confirmation process. No bank API, automated debit, or automated payout is part of this scope.

## 3. Posting lifecycle

1. Buyer and seller agree on final price, discount, tax and shipping.
2. The server creates and freezes an authoritative order financial snapshot.
3. Seller reviews the order and accepts it.
4. In one database transaction, the system revalidates seller tenant, order state and financial snapshot; assesses the 7% commission exactly once; records the commission obligation; and changes the order state to accepted.
5. Seller commission payment, adjustment, waiver, or reversal is a separate authorized financial event with evidence, actor, reason, policy version and idempotency key. Never rewrite historical entries.

The seller-acceptance transaction must be atomic and idempotent. A failed commission posting must roll back the order acceptance; duplicate requests must not duplicate commission.

### 3.1 Outstanding commission cap and seller suspension

- The maximum permitted outstanding commission balance is **2,000,000 toman (20,000,000 IRR)** per seller tenant and currency.
- The cap applies to the seller's cumulative outstanding commission balance, not to a single settlement batch.
- The acceptance gate must calculate the projected outstanding balance from the authoritative commission snapshot before committing acceptance. If the projected balance would exceed the cap, the order must not be accepted; the seller receives a clear cap warning and the account enters the commission-limit suspension state. This prevents an accepted order from pushing the recorded balance beyond the approved ceiling.
- If an accepted order brings the outstanding balance exactly to the cap, that order and its commission are recorded atomically; immediately afterward, further order acceptance is suspended.
- Suspension blocks accepting new orders only. It must not disable login, the seller panel, wallet/history views, existing orders, or order follow-up.
- After the seller pays the outstanding commission and an authorized RINOVYX operator verifies and records the payment, the outstanding balance is recalculated. The suspension is lifted only when the balance is below the cap and the verification event is committed.
- Payment submission alone is not payment confirmation. No automated debit, bank API, or unverified self-marking-as-paid is permitted.
- Suspension, warning, payment verification and reinstatement must be auditable, tenant-scoped and idempotent. Do not delete or rewrite commission assessments.

## 4. Explicitly excluded from RM10

- Buyer wallet, buyer credit, buyer reservations or buyer debt.
- Seller redemption receivable for buyer credit.
- Credit grants, expiry, redemption or mixed-tender refunds.
- Automatic netting, cash custody, escrow, payment gateway, bank integration or automated transfers.
- Automated collection/debit of seller commission.
- Automated seller payouts.
- Buyer financial adjudication or cross-tenant buyer financial accounts.
- Commission assessment based on delivery, fulfillment or the retired two-hour confirmation workflow.

These exclusions are scope boundaries, not permission to delete legacy source or historical financial records. Old buyer-deposit and buyer-credit code must be marked legacy/retired with dependency and data-retention notes, not removed speculatively.

## 5. Commission settlement remains a separate operational decision

The wallet can accurately record commission assessed and outstanding without pretending that payment has occurred. Before enabling a seller-facing "pay commission" action or marking any amount paid, define and approve:
- accepted payment method(s);
- who receives and verifies payment;
- evidence and reconciliation reference;
- payment confirmation authority;
- refunds, overpayments, partial payments and duplicate-payment handling;
- the payment method(s), payment destination, evidence format and authorized operator/reconciliation workflow.

The 2,000,000-toman cap is now explicitly approved as the maximum cumulative outstanding commission balance per seller tenant and currency.

## 6. Technical release gates

- Reconcile the current order-confirmation route and legacy deposit-v1 storefront path. Do not connect the new wallet to the old deposit confirmation requirement.
- Build immutable server-owned final merchandise snapshot and versioned 7% commission policy evidence.
- Use seller-tenant account isolation and enforce RLS/authorization on every read and write.
- Use append-only journal entries, unique source event/idempotency constraints, balanced accounting postings and concurrency tests.
- Confirm currency and minor-unit rounding rules before runtime calculation.
- Enforce the 2,000,000-toman outstanding-balance cap with a projected-balance acceptance guard and an auditable seller-order-acceptance suspension state.
- Add authorized commission adjustment/payment events only after their evidence contract is approved.
- Reconcile migration lineage before assigning any migration number. Do not repurpose old buyer-credit/deposit migrations.
- Complete exact-head CI, PostgreSQL upgrade/RLS tests, duplicate-acceptance and rollback tests, and a release review before activation.

## 7. RM10 acceptance tests

- Seller A cannot view or mutate seller B's commission wallet.
- A commission is assessed once and only once at seller acceptance.
- Commission basis is final discounted merchandise value; tax/shipping are excluded.
- Buyer-credit or payment amount cannot reduce the commission basis.
- Failed journal posting rolls back order acceptance.
- Duplicate acceptance cannot duplicate commission.
- No seller payment is marked paid without an approved payment-confirmation record.
- A seller at exactly 2,000,000 toman outstanding cannot accept another order.
- An order whose commission would push projected outstanding above 2,000,000 toman cannot be accepted.
- Reaching the cap suspends new order acceptance only; login, panel, wallet, history and existing-order access remain available.
- Verified payment that brings outstanding below the cap can reinstate order acceptance through an audited event.
- Adjustments, waivers and reversals are separately authorized, reasoned, immutable and auditable.
- No buyer-wallet tables, endpoints, UI, migrations or dependencies are introduced by this release.

## 8. Supersession and unresolved decisions

This scope supersedes earlier buyer-global credit and seller-redemption design statements for the current RM10 release. Historical documents remain preserved as historical decision evidence and must be cross-referenced as superseded.

Still unresolved: seller commission payment method and confirmation workflow; currency rounding; adjustment/waiver authority; post-acceptance order cancellation and commission reversal policy. Do not invent these rules.

**Disposition:** Seller commission wallet only. Buyer wallet entirely out of current scope. The seller's cumulative outstanding commission is capped at 2,000,000 toman; reaching the cap suspends new order acceptance while preserving account and historical access. Documentation update only; no runtime code, schema, migration, database, payment, merge or deployment changed.
