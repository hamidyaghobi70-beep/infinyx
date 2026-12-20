# RINOVYX V1 — Buyer Deposit and Seller Commission Assignment Policy

- Document ID: RINOVYX-FINANCE-POLICY-001
- Revision: R0.6
- Supersedes: R0.5
- Status: FOUNDER-CONFIRMED COMMERCIAL INTENT — LEGAL / TAX / ACCOUNTING REVIEW REQUIRED
- Runtime status: PRIVATE MVP ONLY; production financial execution is disabled
- Financial execution: NOT AUTHORIZED

## 1. Controlling V1 commercial arrangement

For the first ten pilot stores, the buyer-facing transaction and the private seller-platform commercial arrangement are separate:

1. The buyer sees the order total and a separately stated amount labelled **بیعانه** (deposit).
2. The buyer pays the deposit using the payment instructions presented for that order. The designated RINOVYX receiving account may receive this amount under a documented seller authorization/collection arrangement.
3. As between buyer and seller, the deposit is the seller's deposit for the order, subject to the buyer terms, fulfilment conditions, cancellation and refund rules.
4. Separately, under the private commercial agreement between the seller and RINOVYX, the seller irrevocably (to the extent legally permitted) assigns or directs the deposit amount to satisfy the seller's commission obligation to RINOVYX. RINOVYX retains the amount as its commission under that agreement.
5. The buyer pays the remaining order balance directly to the seller at delivery/collection, according to the order terms.
6. RINOVYX does not receive, hold or later forward the remaining seller-direct balance.

The buyer is not a party to, and need not be shown, the private commission rate, commission calculation, seller-RINOVYX negotiation, revenue split, or other confidential commercial terms. Do not expose those internal terms in buyer-facing UI, order confirmation, public pages, or buyer notifications.

This confidentiality rule does not permit misleading statements. Buyer-facing information must accurately state the deposit amount, when and how it is paid, the actual payment recipient/payment channel, whether and under what conditions it is refundable or credited, the remaining balance and when it is due, and who fulfils the order. Do not falsely say the deposit is held in escrow, paid into the seller's bank account, or refundable if that is not true. The label **بیعانه** alone is not a substitute for clear deposit and refund terms.

## 2. Buyer-facing checkout

The checkout should present, in plain Persian:
- total order price;
- the amount due now, labelled **بیعانه**;
- the remaining amount due directly to the seller at delivery/collection;
- the actual payment instructions and recipient for the deposit;
- the material deposit conditions: whether it is refundable, when it may be forfeited or returned, and how cancellation/disputes are handled;
- seller identity/contact and fulfilment responsibility as required by applicable law and the approved buyer terms.

Do not display internal labels such as "RINOVYX commission", "platform commission", commission percentage, seller commission debt, or the private seller agreement to the buyer unless a legal disclosure is specifically required. Legal disclosure requirements override commercial confidentiality.

## 3. Seller agreement and commission settlement

The seller agreement must separately and expressly establish:
- that the deposit is taken for the seller's order under the buyer-seller transaction;
- that the seller authorizes the specified collection channel/account to receive the deposit on the seller's behalf, if legally valid;
- that the seller directs/assigns the deposit amount to discharge the seller's commission obligation to RINOVYX;
- the exact commission basis, category rate, calculation, tax/invoice treatment and effective policy version;
- the treatment of cancellations, refunds, returns, chargebacks, partial deposits, failed delivery, disputes and any commission reversal;
- the seller's duty to collect the remaining balance directly from the buyer at delivery;
- the seller's responsibility for fulfilment, product quality, delivery, returns and remedies.

Do not implement the deposit-as-commission setoff unless the seller authorization, collection authority and assignment/setoff language have been approved for the applicable jurisdiction. If the arrangement is not legally valid, block real-money operation and revise the payment model rather than silently treating seller money as platform revenue.

## 4. Manual V1 payment operations

A payment gateway, bank API, open-banking feed, automated bank polling, automated transaction matching and automated payout integration are not V1 requirements.

For the deposit leg:
- buyer payment submission is evidence submitted, not bank verification;
- an authorized Founder/finance operator manually checks actual bank activity;
- the system records amount, currency, date/time, bank reference when available, order association, verifier actor, verification timestamp and result;
- screenshots, SMS messages and buyer-entered references are not independent bank-confirmed evidence;
- the system separately records the buyer's deposit obligation, deposit submission, manual bank verification and the seller-to-RINOVYX commission setoff/recognition event.

For the remaining balance:
- buyer pays the seller directly at delivery/collection;
- seller confirms receipt in the system;
- that confirmation is recorded as seller-reported unless independently evidenced;
- RINOVYX must not represent seller-reported receipt as a bank-confirmed event.

The receiving account is used only for the deposit leg under the approved arrangement. Account details must be delivered through an approved private operational channel. Never commit account numbers, IBANs, card numbers, credentials, OTPs, certificate PINs, private keys or unredacted statements to Git, source code, logs or public pages.

## 5. Ledger and order accounting

Keep these facts distinct for each order:
- gross order price;
- deposit amount due;
- deposit submission and manual bank-verification state;
- legal/contractual characterization of the deposit as seller deposit;
- seller authorization/assignment reference;
- commission obligation and its approved amount/policy version;
- commission satisfaction/setoff event and its evidence;
- remaining balance payable directly to seller;
- seller-reported receipt state for the direct balance;
- tax, discount, shipping, refund, cancellation and dispute adjustments.

Do not automatically classify the deposit as RINOVYX revenue merely because it arrived in the designated account. Revenue recognition and legal ownership must follow the approved contract and accounting policy. The seller-direct balance is never RINOVYX cash, revenue, custody, payable or payout.

Use integer minor units, explicit currency, documented rounding, immutable order snapshots, stable idempotency keys and append-only financial events. Refunds and corrections create linked adjustments rather than rewriting original records. Do not use floating-point arithmetic or implicit foreign-exchange conversion.

## 6. Commission eligibility and versioning

V1 commission is category-based, not a universal flat rate. The applicable category policy must be approved, versioned and snapshotted on the order. A later rate change must not rewrite historical orders.

An order may be marked commission-eligible only when storefront attribution, order snapshot, category, policy version, seller authorization and deposit/commission amounts are resolved. No generic 5% default, tenant-wide flat fallback, campaign-only eligibility requirement or unapproved rate may be used. Missing or ambiguous values fail closed.

Commission is calculated from the approved sale-price basis, not seller profit. Seller discounts do not reduce the commission basis unless a later signed commercial policy explicitly changes this rule. Exact category rates remain subject to a separately approved commercial schedule.

## 7. Returns, cancellations and disputes

The deposit's refundability, cancellation treatment, chargeback handling and commission reversal/setoff must be explicitly defined in the buyer terms and seller agreement before launch. The software must support linked adjustments without rewriting the original order, deposit evidence or commission event. Do not promise automatic refunds in V1.

## 8. Service continuity and enforcement

Any internal follow-up interval is a manual review/follow-up rule only; it is not an automatic enforcement trigger. Automatic seller suspension or reactivation is NOT authorized in V1/V0.1. No worker, scheduler, route or database trigger may suspend or reactivate a seller solely because time elapsed or a payment state is unverified.

## 9. Technical and security boundaries

- No payment gateway, bank API, open-banking feed, webhook, polling worker, automated bank matching or automated payout is required or authorized for V1.
- Manual verification of the deposit leg must be actor-attributed and audited.
- Seller-direct balance receipt is not bank-verified by RINOVYX; label it as seller-reported unless independently evidenced.
- Enforce tenant scope with PostgreSQL RLS and least-privilege roles.
- Keep audit events append-only and financial transitions idempotent.
- Store event instants in UTC and derive business dates using IANA zone Asia/Tehran.
- No sensitive banking details or authentication material may be committed to Git or written to application logs.

## 10. Approval boundaries and acceptance criteria

This policy authorizes documentation and private implementation only. It does not authorize real-money operation, production deployment, merge, live migration, automated bank integration or public launch.

Acceptance criteria:
1. Buyer sees the order total, deposit, remaining amount and accurate payment/refund conditions.
2. Buyer-facing UI does not disclose private seller-RINOVYX commission negotiations or rates, unless legally required.
3. Buyer is not misled about the deposit recipient, conditions, refundability or seller fulfilment responsibility.
4. Seller agreement authorizes deposit collection and commission assignment/setoff in legally valid terms.
5. Buyer pays the remaining balance directly to the seller at delivery/collection.
6. Deposit submission and manual bank verification are separate audited states.
7. Seller-reported receipt of the direct balance is not misrepresented as bank-confirmed by RINOVYX.
8. The deposit's legal character, commission recognition and any setoff are represented separately in the ledger.
9. Commission policy is category-based, versioned and snapshotted; no flat 5% fallback is silently applied.
10. Refund, cancellation, return and dispute rules are contractually clear before real-money operation.
11. Legal, tax and accounting review is completed before launch.
12. No automated payout, bank integration, suspension or reactivation occurs in V1.
