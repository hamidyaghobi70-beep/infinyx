# SUPERSEDED — RINOVYX V1 Manual Payment, Commission and Seller Settlement Policy R0.4

This historical revision is superseded by **RINOVYX V1 Buyer Deposit and Direct Seller Balance Policy R0.5**.

R0.4 incorrectly described the Founder-designated account as receiving the full buyer order amount and the Founder manually paying the seller. That is not the Founder-confirmed V1 model.

The controlling R0.5 split-payment flow is:
- buyer pays the displayed RINOVYX commission/deposit to the RINOVYX receiving account;
- buyer pays the remaining order balance directly to the seller;
- RINOVYX does not receive or forward the seller-direct balance.

Retained below for historical audit only; not a current operating instruction.

# RINOVYX V1 — Manual Payment, Commission and Seller Settlement Policy

- Document ID: RINOVYX-FINANCE-POLICY-001
- Revision: R0.4
- Supersedes: R0.3
- Status: FOUNDER-DIRECTED V1 OPERATING DESIGN — LEGAL / TAX / ACCOUNTING REVIEW REQUIRED
- Time zone: Asia/Tehran
- Runtime status: PRIVATE MVP ONLY; production financial execution is disabled
- Financial execution: NOT AUTHORIZED

## 1. Controlling V1 payment model

For the first ten pilot stores, RINOVYX V1 uses a deliberately manual banking process. A payment gateway, bank API, open-banking feed, automated bank polling, automated transaction matching, and automated payout integration are not V1 requirements.

The intended V1 flow is:
1. The buyer transfers the order amount to the Founder-designated RINOVYX receiving account/Sheba, whose details are supplied only through an approved private operational channel.
2. The Founder/authorized owner manually checks the actual bank account activity and confirms whether the transfer was received.
3. The authorized operator records the payment amount, date/time, bank reference or tracking identifier when available, order/statement association, verification actor, verification timestamp, and outcome in the private system.
4. The system calculates and records the seller payable, RINOVYX commission, fees, refunds/adjustments, and remaining balances using deterministic ledger entries.
5. Seller settlement is initiated manually by the authorized owner and its evidence/status is recorded in the system.

A buyer-uploaded screenshot, SMS, seller statement, or user-entered reference is a submission or supporting clue only. It is not independently bank-confirmed evidence. The verification record must identify that the confirmation was performed manually against the actual bank account activity.

The receiving account must be explicitly approved by the Founder for this operational purpose. Never place account numbers, IBANs, card numbers, bank credentials, OTPs, certificate PINs, private keys, or unredacted bank statements in Git, source code, logs, public pages, or ordinary support messages.

## 2. Legal and accounting gate — unresolved before real money

The Founder-directed operating design contemplates receipt of buyer funds into a Founder-designated account and subsequent manual settlement of the seller's payable. This creates custody, agency, consumer-protection, tax, invoicing, accounting, dispute, refund, and insolvency risks that must be reviewed for the applicable jurisdiction.

Before accepting any real buyer payment under this flow, obtain documented legal, tax, and accounting confirmation covering at least:
- whether the account holder may receive and temporarily hold buyer funds for the seller/platform arrangement;
- the correct contracting parties and the platform's role as intermediary/agent;
- ownership and segregation of seller funds, platform commission, taxes, fees, refunds and disputed amounts;
- required invoices, receipts, records, disclosures, refund timelines and consumer remedies;
- permitted account type and bank terms for this commercial use;
- seller agreement, buyer terms, privacy notice and complaint handling.

Until this gate is satisfied, the flow is a private implementation/design target only. Do not represent the account as an escrow or safeguarded client-money account unless that status is legally established. Do not launch real transactions merely because the software supports manual recording.

## 3. Ledger and financial separation

Manual verification must not turn accounting into manual arithmetic. The application must calculate and preserve a double-entry-compatible, append-only financial record (or an equivalently controlled immutable subledger) for every financial transition.

At minimum, represent separately:
- gross buyer payment received;
- seller payable / seller funds held for settlement;
- RINOVYX commission earned or receivable;
- bank or payment fees, if any;
- taxes or statutory deductions, where applicable;
- refunds, returns, chargebacks and dispute reserves/adjustments;
- seller settlement amount, transfer reference and settlement status;
- unresolved, partial, excess, duplicate, reversed or unmatched amounts.

The gross buyer transfer must never be classified entirely as RINOVYX revenue. The seller's payable and RINOVYX's commission must remain distinct in balances, statements, reports and exports. A seller payout is not complete merely because it was requested; it requires manual execution and recorded transfer evidence.

Use integer minor units, explicit currency, documented rounding, stable idempotency keys, and immutable linked adjustments. Never use floating-point arithmetic or implicit foreign-exchange conversion. Preserve original order, payment, commission, statement and ledger records; refunds and corrections create linked entries rather than rewriting history.

## 4. Commission eligibility and versioning

V1 commission is category-based, not a universal flat rate. The applicable category policy must be approved, versioned and snapshotted on the eligible order/assessment. A later rate change must not rewrite historical assessments.

A sale may be assessed only when:
1. it is attributable to an eligible RINOVYX storefront/link under the approved attribution rule;
2. the order and commercial terms are stored in an immutable snapshot;
3. category and applicable commission-policy version are resolved;
4. the buyer payment has been manually verified through the approved operational workflow;
5. the seller payable and RINOVYX commission can be calculated without ambiguity.

No generic 5% default, tenant-wide flat fallback, campaign-only eligibility requirement, or unapproved rate may be used. Missing or ambiguous attribution, category, evidence, currency, or rate must fail closed.

Commission is calculated from the approved sale-price basis, not seller profit. Seller discounts do not reduce the commission basis unless a later signed commercial policy explicitly changes this rule. The exact category rates remain subject to a separately approved commercial schedule.

## 5. Manual verification and settlement controls

- Only an explicitly authorized Founder/finance operator may mark a bank receipt manually verified.
- The verifier must inspect the actual bank account activity, not merely trust an uploaded image or user-entered claim.
- Record the verifier actor, verification time, amount, currency, bank reference when available, and associated order/statement.
- A submitted item and its verification decision must be separate state transitions. The submitter must not be able to self-verify.
- Partial, duplicate, excessive, pending, reversed, unmatched or ambiguous transfers remain unresolved.
- Seller settlement is manual in V1. Record the intended payee, amount, currency, operator, execution date, transfer reference/evidence and final status.
- Restrict access to seller payout details; encrypt sensitive fields where stored and redact them from logs and routine exports.
- No automatic deduction, wallet transfer, bank initiation, automated payout, or bank-feed reconciliation is authorized.

## 6. Collection timing and service continuity

The internal 24-hour follow-up interval is measured from the database-recorded seller confirmation of receiving the buyer's payment, subject to the applicable legal invoice issue and due dates. It is a follow-up window, not an automatic enforcement trigger.

If the invoice is not legally due, the collection item remains pending. After the applicable due date, an item may be escalated for manual finance review with reason, evidence, actor and timestamp.

Automatic seller suspension or reactivation is NOT authorized in V1/V0.1. No worker, scheduler, route or database trigger may suspend or reactivate a seller solely because time elapsed or a payment state is unverified. Financial reminders and review must not block existing customer orders, seller access, support, dispute handling or fulfilment.

## 7. Returns, refunds and disputes

Returns, refunds, chargebacks and disputes create linked adjustment records. They do not overwrite the original order, payment, commission assessment, statement, settlement or ledger history. Refund execution is a separately authorized manual operational action and must have recorded evidence and an accountable actor. Do not promise automated refund handling in V1.

## 8. Technical and security boundaries

- Bank API, gateway, webhook, polling worker, automated bank matching and payout adapters remain disabled and are not required for V1.
- Do not provision bank credentials or a bank-feed worker for V1.
- Store event instants in UTC and derive business dates using IANA zone Asia/Tehran; do not hard-code a UTC offset.
- Enforce tenant scope with PostgreSQL RLS and least-privilege roles.
- Keep audit events append-only and transactionally bound to the business operation.
- Financial transitions must be idempotent and fail closed on missing actor identity, ambiguous evidence, duplicate references, invalid amounts or persistence failure.
- No sensitive banking details or authentication material may be committed to Git or written to application logs.
- The legacy automated bank-reconciliation design is future-only and must not be activated by V1 configuration.

## 9. Approval boundaries

This policy authorizes documentation and private implementation of a manual V1 payment-verification, ledger and seller-settlement workflow only. It does not authorize:
- real customer payments or commission collection before legal/tax/accounting approval;
- payment-gateway or bank-provider activation;
- automated bank-feed reconciliation or automated payouts;
- automatic seller suspension/reactivation;
- production deployment, merge, live migration, or public launch.

## 10. V1 acceptance criteria

1. No payment gateway or bank API is required to onboard the first ten pilot stores.
2. Buyer transfers are manually checked by an authorized operator against actual account activity.
3. Payment submission and manual verification are distinct, audited actions.
4. Seller payable and RINOVYX commission are always represented separately.
5. Gross buyer receipts are never reported wholly as platform revenue.
6. Seller settlement is manually executed and recorded with evidence.
7. No bank credentials or full account identifiers appear in Git or logs.
8. No automatic payout, deduction, suspension or reactivation occurs.
9. Commission rates are category-based, versioned and snapshotted; no flat 5% fallback is silently applied.
10. Refunds and disputes create linked adjustments without rewriting history.
11. Legal, tax and accounting review is completed before real-money operation.
12. Production financial execution remains disabled until separately approved.
