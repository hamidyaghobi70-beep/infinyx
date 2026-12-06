> **ARCHIVE NOTICE — SUPERSEDED BY R0.2 (2026-12-06)**  
> This version is retained only for decision history. Do not use it as the current product-policy reference. Refer to [`05-finance/RINOVYX-DAILY-SETTLEMENT-AND-SUSPENSION-POLICY-R0.2.md`](../05-finance/RINOVYX-DAILY-SETTLEMENT-AND-SUSPENSION-POLICY-R0.2.md). R0.2 also remains subject to contract, legal and accounting review; financial execution is not authorized.

# RINOVYX — Daily Settlement & Merchant Suspension Policy

- Document ID: RINOVYX-SETTLEMENT-POLICY-001
- Revision: R0.1
- Status: FOUNDER-DIRECTED PRODUCT POLICY — DRAFT FOR CONTRACT / LEGAL / ACCOUNTING REVIEW
- Applies to: RINOVYX first-release merchant pilot
- Time zone: Asia/Tehran
- Runtime status: NOT IMPLEMENTED
- Financial execution: NOT AUTHORIZED

## 1. Decision

RINOVYX uses a **daily calendar-day settlement batch**, not a rolling 24-hour timer per order and not immediate settlement after each sale.

Each settlement day is the interval:
- Opens: 00:00:00 Asia/Tehran, inclusive.
- Closes: 00:00:00 Asia/Tehran on the following calendar day, exclusive.
- All eligible sales in that interval are grouped into one merchant settlement statement.
- The merchant may continue receiving sales and RINOVYX services during that day, even if an earlier reminder has not yet been paid.
- The full daily amount due must be settled by the end of that same settlement day.

A sale at 13:00, another at 16:00 and another at 18:00 are grouped into the same daily statement. RINOVYX does not demand a separate payment after each order.

## 2. Daily operating sequence

1. **During the day:** record orders, source attribution and seller-confirmed receipt of customer payment. Calculate the provisional commission using the applicable versioned merchant rule.
2. **Seller visibility:** show a continuously updated daily statement with each order, eligible net amount, commission, adjustments, total due and settlement status.
3. **Reminders:** send concise, respectful reminders at configured times before the cutoff. A reminder is not a suspension and does not stop sales.
4. **Day close:** at 00:00 Asia/Tehran, freeze the preceding day's statement and determine the unpaid balance.
5. **Paid in full:** mark the statement settled only after RINOVYX verifies receipt of the merchant's commission payment.
6. **Unpaid:** if any undisputed payable balance remains unpaid at cutoff, suspend new revenue-generating activity from the next day until the overdue balance is verified as settled.
7. **Reactivation:** restore the merchant's eligible activity after payment verification and required risk checks. Reactivation must be auditable; it is not triggered by a screenshot or an unverified client-side claim.

## 3. What suspension means

While suspended, the merchant must retain access to:
- sign-in and the merchant dashboard;
- daily statements, order history and calculation details;
- outstanding balance and payment instructions;
- payment evidence submission;
- support and a documented dispute/appeal path.

The system must block:
- new RINOVYX campaign activation or execution;
- new RINOVYX-sourced lead acquisition and follow-up activity;
- new commission-generating sales services;
- creation or activation of new campaigns while suspended.

Existing customer orders, fulfilment obligations, customer communications already in progress and access to customer/order records must not be silently deleted or obstructed. Suspension is a restriction on new RINOVYX-provided growth services, not a way to seize the merchant's store or customer data.

## 4. Commission basis and settlement statement

The default pilot commission remains **5% (500 basis points)** of eligible net merchandise sales attributable to RINOVYX, unless a different flat rate is expressly recorded in a signed merchant agreement and immutable rule version.

The eligible net merchandise basis:
- includes merchandise value after merchant-funded discounts;
- excludes VAT/sales tax, shipping, delivery and separately stated payment/handling fees;
- excludes cancelled, refunded, returned, charged-back, duplicate and non-attributable items;
- requires seller-confirmed receipt of customer funds or approved, reliable payment evidence.

The statement must preserve order-level calculation snapshots, attribution evidence, rate/rule version, currency, rounding, adjustments and timestamps. Calculate using integer minor units and the documented half-up rule. Do not mix currencies or silently convert FX.

## 5. Refunds, disputes and corrections

A later return, refund or chargeback must create a linked, auditable reversal/adjustment; it must never rewrite the original statement or ledger event.

- If the original commission has not been paid, reduce the open amount due by the verified adjustment.
- If it has already been settled, record a merchant credit against a future statement where the contract permits.
- Do not create an unbounded negative balance, automatic debit or collection action in the MVP.
- Disputed line items must be separately identified. The undisputed balance remains due; a documented dispute must not silently erase unrelated obligations.
- Contract language must define evidence, deadlines, responsibility and treatment of post-settlement refunds before launch.

## 6. Payment and verification controls

The MVP may use manual bank transfer and manual reconciliation to avoid payment-provider costs. It must not claim a payment is complete merely because the merchant uploads a screenshot or enters a reference number.

A payment record must include merchant, statement, amount, currency, payment reference/evidence, submitted timestamp, verifier, verified timestamp and audit correlation. Only an authorized reconciliation role may mark it received. Duplicate submissions must be idempotently handled.

No customer funds are held by RINOVYX. No automatic deductions, wallet custody, payment initiation or payout are part of this policy.

## 7. Reliability, fairness and security requirements

- Use the IANA time-zone identifier `Asia/Tehran`, never a hard-coded UTC offset.
- Store canonical timestamps in UTC and calculate calendar-day boundaries in the named time zone.
- Define an explicit grace/operational buffer for scheduler delays without extending the merchant's contractual due date invisibly. Any grace policy must be disclosed in the merchant agreement.
- The close job must be idempotent, retryable and safe under concurrent execution.
- A failed scheduler, database outage or RINOVYX-side payment-verification outage must not falsely suspend a merchant. Fail closed for new campaign execution only when the system can prove the unpaid state; otherwise enter a review/hold state and alert operations.
- Suspension/reactivation events, statement snapshots, reminders, payment verification, disputes and overrides must be append-only auditable events.
- No staff member may silently edit a balance or bypass suspension. Corrections require a reason, actor, evidence and audit record.
- Tenant isolation and permission checks apply to every read and write.

## 8. Commercial and legal prerequisites

Before production use, the merchant agreement must clearly state:
- the daily settlement period and Asia/Tehran time zone;
- the exact cutoff and payment-verification method;
- the 5% default and any agreed flat override;
- eligible sale definition, attribution window and commission basis;
- refund, return, chargeback and dispute rules;
- reminder channels and timing;
- what is suspended, what remains accessible and how reactivation works;
- treatment of outages, payment delays and disputed amounts.

Obtain jurisdiction-specific legal, tax and accounting review before collecting real commission. This policy is a product decision, not legal or accounting advice.

## 9. Explicit exclusions and approval boundaries

This policy does not authorize production financial execution, automated bank access, payment-provider connection, automatic collection, deductions, wallet custody, public launch, deployment or merge.

The policy is approved as a Founder-directed product requirement for design and implementation planning. It remains draft until the contract, accounting treatment, implementation, security review and exact-head tests are complete.

## 10. Acceptance criteria

The implementation is not complete until tests demonstrate:
1. Multiple paid/verified sales during one Tehran calendar day create one daily statement.
2. No per-order immediate settlement demand is created.
3. Reminders do not suspend the merchant before cutoff.
4. A fully verified payment before cutoff settles the statement and avoids suspension.
5. An unpaid undisputed balance at cutoff suspends only new RINOVYX growth services.
6. Dashboard, statements, payment submission and dispute access remain available during suspension.
7. Verified settlement reactivates the merchant exactly once and creates an audit event.
8. Duplicate scheduler runs, duplicate payment submissions and concurrent settlement attempts are idempotent.
9. Refunds and chargebacks create linked adjustments without rewriting history.
10. Asia/Tehran midnight boundaries, UTC persistence and scheduler outages are covered by deterministic tests.
11. Tenant isolation prevents one merchant from reading or changing another merchant's statements or suspension state.
12. CI passes on the exact PR head before the change is considered verified.
