# RINOVYX V1 — Buyer Deposit and Direct Seller Balance Policy

- Document ID: RINOVYX-FINANCE-POLICY-001
- Revision: R0.5
- Supersedes: R0.4
- Status: FOUNDER-DIRECTED V1 COMMERCIAL FLOW — LEGAL / TAX / ACCOUNTING REVIEW REQUIRED
- Runtime status: PRIVATE MVP ONLY; production financial execution is disabled
- Financial execution: NOT AUTHORIZED

## 1. Controlling V1 transaction flow

For the first ten pilot stores, the agreed commercial flow is a split payment:
1. At checkout, the buyer sees the full order price and a separately itemized amount labelled as the RINOVYX deposit/service commission.
2. The buyer pays that deposit amount to the Founder-designated RINOVYX receiving account through the manually operated V1 payment process.
3. The deposit is the RINOVYX commission under the commercial agreement between RINOVYX and the seller. It is not a seller deposit, escrow balance, or amount held for later transfer to the seller.
4. The remaining order balance is paid by the buyer directly to the seller using the seller's disclosed payment method.
5. RINOVYX does not receive, hold, or later forward the remaining seller balance.
6. The system records both payment legs separately and reconciles the order's gross price, RINOVYX commission/deposit, and seller-direct balance.

The exact checkout wording must not mislead the buyer about the recipient or nature of the amount. The buyer-facing label should identify it as a RINOVYX service fee/commission (for example, "بیعانه خدمات رینوویکس — سهم خدمات و واسطه‌گری رینوویکس") and explain that the remaining amount is paid directly to the seller. Do not label it simply as a seller deposit or imply that it will be credited to the seller's account.

## 2. Checkout disclosure and buyer understanding

Before the buyer confirms the purchase, the checkout must clearly disclose:
- full order price;
- amount payable to RINOVYX as its service commission/deposit;
- remaining balance payable directly to the seller;
- that the RINOVYX amount is retained as the platform's agreed commission and is not forwarded to the seller;
- who is responsible for fulfilment, delivery, returns and remedies, and how RINOVYX handles complaints.

The seller's agreement, buyer terms, order confirmation and payment instructions must describe the same split-payment model. Do not hide the commission's recipient or characterize it as a refundable deposit unless the actual contractual and refund rules support that description.

## 3. Manual V1 payment operations

A payment gateway, bank API, open-banking feed, automated bank polling, automated transaction matching and automated payout integration are not V1 requirements.

For the RINOVYX commission leg:
- the buyer transfers only the displayed RINOVYX deposit/commission to the Founder-designated receiving account;
- an authorized Founder/owner manually checks actual bank activity;
- the operator records amount, currency, date/time, bank reference when available, order association, verifier actor, verification timestamp and result;
- screenshots, SMS messages and buyer-entered references are submissions only, not bank-confirmed evidence.

For the seller leg:
- the buyer pays the remaining balance directly to the seller;
- RINOVYX does not collect or settle that balance;
- the seller remains responsible for confirming receipt and fulfilling the order;
- any seller receipt attestation is recorded separately from RINOVYX's bank verification and must not be represented as bank-confirmed by RINOVYX.

The Founder-designated receiving account is used only for the RINOVYX commission leg in this model. Account details must be delivered through an approved private operational channel. Never commit account numbers, IBANs, card numbers, credentials, OTPs, certificate PINs, private keys or unredacted statements to Git, source code, logs or public pages.

## 4. Legal, tax and accounting gate

This flow requires documented legal, tax and accounting review before real-money operation. Review must confirm:
- the legal nature of the RINOVYX service commission and whether calling it a "deposit/بیعانه" is appropriate and non-misleading;
- whether the buyer-facing disclosure and split-payment arrangement comply with consumer and e-commerce rules;
- correct contracting parties, agency/intermediary role and seller obligations;
- invoice, receipt, tax, refund, cancellation, dispute and chargeback treatment for the RINOVYX commission leg;
- whether the receiving account may be used for this commercial commission revenue and whether a business account is required;
- privacy, complaint handling, seller agreement and buyer terms.

Do not describe the RINOVYX receiving account as escrow or safeguarded client money. Do not launch real transactions merely because the software supports manual recording.

## 5. Ledger and order accounting

The system must keep these amounts distinct for every order:
- gross order price;
- RINOVYX commission/deposit due;
- RINOVYX commission received and its manual verification state;
- remaining seller-direct balance;
- seller's reported receipt state for that direct balance;
- discounts, taxes, fees, refunds, cancellations and disputes as applicable.

The seller-direct balance is not RINOVYX cash, revenue, payable, custody or settlement. Do not create a fictitious seller payout for money RINOVYX never received. RINOVYX commission revenue is only the agreed commission amount, not the gross order price.

Use integer minor units, explicit currency, documented rounding, immutable order snapshots, stable idempotency keys and append-only financial events. Refunds and corrections create linked adjustments rather than rewriting original records. Do not use floating-point arithmetic or implicit foreign-exchange conversion.

## 6. Commission eligibility and versioning

V1 commission is category-based, not a universal flat rate. The applicable category policy must be approved, versioned and snapshotted on the order. A later rate change must not rewrite historical orders.

An order may be marked commission-eligible only when storefront attribution, order snapshot, category, policy version and displayed split amounts are resolved. No generic 5% default, tenant-wide flat fallback, campaign-only eligibility requirement or unapproved rate may be used. Missing or ambiguous values fail closed.

Commission is calculated from the approved sale-price basis, not seller profit. Seller discounts do not reduce the commission basis unless a later signed commercial policy explicitly changes this rule. Exact category rates remain subject to a separately approved commercial schedule.

## 7. Returns, cancellations and disputes

The commission's refundability, cancellation treatment, chargeback handling and dispute allocation must be explicitly defined in the buyer terms and seller agreement before launch. The software must support linked adjustments without rewriting the original order or payment evidence. Do not promise automatic refunds in V1.

## 8. Service continuity and enforcement

The internal 24-hour follow-up interval remains a manual review/follow-up rule only where applicable; it is not an automatic enforcement trigger. Automatic seller suspension or reactivation is NOT authorized in V1/V0.1. No worker, scheduler, route or database trigger may suspend or reactivate a seller solely because time elapsed or a payment state is unverified.

## 9. Technical and security boundaries

- No payment gateway, bank API, open-banking feed, webhook, polling worker, automated bank matching or automated payout is required or authorized for V1.
- Manual verification of the RINOVYX commission leg must be actor-attributed and audited.
- Seller-direct payment receipt is not bank-verified by RINOVYX; label it as seller-reported unless independently evidenced.
- Enforce tenant scope with PostgreSQL RLS and least-privilege roles.
- Keep audit events append-only and financial transitions idempotent.
- Store event instants in UTC and derive business dates using IANA zone Asia/Tehran.
- No sensitive banking details or authentication material may be committed to Git or written to application logs.

## 10. Approval boundaries and acceptance criteria

This policy authorizes documentation and private implementation only. It does not authorize real-money operation, production deployment, merge, live migration, automated bank integration or public launch.

Acceptance criteria:
1. Checkout itemizes gross order price, RINOVYX commission/deposit and seller-direct remainder.
2. Buyer is explicitly told that the RINOVYX amount is the platform commission and is not forwarded to the seller.
3. Buyer pays the RINOVYX amount to the approved receiving account through manual V1 operations.
4. Buyer pays the remaining amount directly to the seller.
5. RINOVYX never records the seller-direct remainder as its own cash, revenue, custody or payable.
6. RINOVYX commission receipt is manually checked against actual bank activity and audited.
7. Seller-reported receipt of the direct balance is not misrepresented as bank-confirmed by RINOVYX.
8. Commission policy is category-based, versioned and snapshotted; no flat 5% fallback is silently applied.
9. Refund, cancellation and dispute rules are contractually clear before real-money operation.
10. Legal, tax and accounting review is completed before launch.
11. No automated payout, bank integration, suspension or reactivation occurs in V1.
