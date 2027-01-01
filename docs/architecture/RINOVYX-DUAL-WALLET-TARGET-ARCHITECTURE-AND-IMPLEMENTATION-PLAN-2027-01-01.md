# RINOVYX Seller Commission Wallet — Target Architecture and Suspension Policy

**Status:** DRAFT — target architecture; design only, not an implementation or financial activation authorization  
**Date:** 2027-01-02  
**Supersedes:** Earlier dual-wallet target architecture for the current RM10 release  
**Detailed source audit and persistence plan:** PR #429 — https://github.com/hamidyaghobi70-beep/infinyx/pull/429

## 1. Architectural decision

The current RM10 release contains exactly one wallet: a **seller-tenant commission wallet**. It records the seller's 7% commission obligation to RINOVYX.

The buyer wallet is out of scope. Do not implement buyer-global credit accounts, buyer balances, reservations, capture, buyer debt, seller credit-redemption receivables, or any financial event that creates a seller payable from buyer credit.

The commission wallet is not a bank account, cash wallet, escrow, payment gateway or funds-custody system. It is an auditable account of commission assessed and, only when properly evidenced, commission paid or otherwise adjusted.

## 2. Commission policy

- Rate: fixed 7%.
- Assessment trigger: seller accepts the order after agreeing the final order terms and independently checking any direct buyer payment due to them.
- Basis: final merchandise value after seller discounts.
- Excluded: separately stated tax and shipping.
- Buyer payment remains directly between buyer and seller. RINOVYX does not verify bank transfers.
- Buyer credit is not part of this release and cannot affect the commission basis.
- Commission is assessed exactly once per accepted order using immutable financial snapshot and policy-version evidence.

## 3. Seller account and tenant isolation

Each seller tenant owns one commission account (or a clearly identified account per currency if multi-currency is later approved). All reads and writes are tenant-authorized. No seller can inspect another seller's commission history or balance.

The account exposes separate derived totals:
- assessed commission;
- confirmed commission payments;
- authorized adjustments/waivers/reversals;
- outstanding commission.

Do not represent an outstanding commission amount as cash held by RINOVYX. Do not expose withdraw, transfer, redeem or buyer-credit functionality.

### 3.1 Outstanding commission cap and suspension

The maximum cumulative outstanding commission balance is **2,000,000 toman (20,000,000 IRR)** per seller tenant and currency. It is not a per-settlement limit.

The order-acceptance gate must calculate projected outstanding commission before committing acceptance. If the projected balance would exceed the cap, acceptance is rejected, a cap warning is shown, and new order acceptance is suspended. If an accepted order brings the balance exactly to the cap, that order is accepted and posted, then further order acceptance is suspended. This prevents the balance from exceeding the cap.

Suspension is deliberately narrow: block new order acceptance only. Keep authentication, seller panel, wallet and history, existing orders, and order follow-up accessible. After payment is received and an authorized RINOVYX operator verifies and records it, recompute outstanding commission; reinstate acceptance only if the balance is below the cap. Payment submission alone never clears the suspension. Every warning, suspension, payment verification and reinstatement must be auditable and idempotent.

## 4. Seller acceptance posting

The order acceptance service must, in one database transaction:
1. lock/revalidate order and seller tenant;
2. load the immutable final financial snapshot;
3. verify the versioned 7% commission policy and eligible merchandise basis;
4. insert the seller commission assessment with a unique order/source-event idempotency key;
5. post balanced journal lines to the seller commission receivable and RINOVYX commission revenue/clearing accounts, using the approved accounting recognition policy;
6. transition the order to accepted and persist actor/time/evidence.

Any failure rolls back the complete transaction. Duplicate or concurrent acceptance requests cannot create a second commission assessment. The commission journal must not depend on buyer wallet state, buyer credit or seller redemption payable.

## 5. Payment and adjustments

Assessment and payment are different events. The system may show assessed/outstanding commission immediately after acceptance, but must not mark commission paid without a separately authorized and evidenced payment confirmation.

Before adding payment UI or write endpoints, approve payment method, recipient, verification authority, evidence/reference, reconciliation, partial/duplicate/overpayment handling and reversal policy. No bank API, automated debit, automated payout or custody is authorized.

Waivers, corrections, refunds, reversals and manual adjustments must be separate append-only events with actor, authority, reason, source reference, timestamp and idempotency key. Never edit or delete the original assessment.

## 6. Legacy boundaries

Existing buyer-deposit, buyer-credit, dual-wallet and seller-redemption proposals are not part of this release. Preserve their history and data; mark them superseded for RM10 and do not wire them into the seller commission wallet.

The current legacy order confirmation/storefront flow must be reconciled before integration. Do not satisfy old deposit verification requirements by inventing a payment receipt or reusing buyer-deposit APIs.

## 7. Release blockers

- Authoritative final discounted-merchandise snapshot and policy version.
- Seller-acceptance route cutover from legacy deposit assumptions.
- Tenant RLS and authorization proof.
- Append-only ledger, unique idempotency and balanced journal.
- Currency precision and rounding rule.
- Approved payment-confirmation workflow before any "paid" status or payment UI.
- Enforce the approved 2,000,000-toman cumulative outstanding commission cap and narrow suspension gate.
- Full migration lineage reconciliation and exact-head CI.
- Adversarial tenant, replay, concurrency and rollback tests.

**Decision:** Seller commission wallet only for RM10. Buyer wallet and seller credit-redemption payable are excluded. The 2,000,000-toman maximum cumulative outstanding commission balance and new-order-only suspension behavior are approved. No runtime or database behavior is changed by this ADR.
