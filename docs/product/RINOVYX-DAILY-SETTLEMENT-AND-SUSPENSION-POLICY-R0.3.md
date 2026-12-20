# SUPERSEDED — RINOVYX Daily Commission Collection and Manual Finance Review Policy

This document is retained as historical revision R0.3 only. It is superseded by **RINOVYX V1 Manual Payment, Commission and Seller Settlement Policy R0.4**.

Do not use R0.3 as the controlling V1 payment-flow specification. In particular, its earlier assumption that the seller receives the buyer's payment directly is no longer the Founder-directed V1 operating design. R0.4 defines the manual receiving-account, manual verification, segregated ledger and manual seller-settlement model.

Historical content below is retained for audit/history and is not an authorization for financial execution.

# RINOVYX — Daily Commission Collection and Manual Finance Review Policy

- Document ID: RINOVYX-SETTLEMENT-POLICY-001
- Revision: R0.3
- Supersedes: R0.2
- Status: FOUNDER-DIRECTED V1 POLICY — SUBJECT TO CONTRACT / LEGAL / ACCOUNTING REVIEW
- Time zone: Asia/Tehran
- Runtime status: PRIVATE MVP ONLY; production finance execution is disabled
- Financial execution: NOT AUTHORIZED

## 1. Purpose and controlling V1 decisions

This revision reconciles the finance workflow with the Founder-directed RINOVYX V1 scope. If any older roadmap, policy draft, acceptance criterion, or runtime assumption conflicts with this revision, this revision controls for V1 until explicitly superseded.

V1 is commission-first, with no mandatory seller subscription. The seller receives customer payment directly. RINOVYX does not custody customer funds, initiate transfers, deduct money automatically, or execute payouts.

The 24-hour interval is a collection/follow-up window tied to a database-recorded seller confirmation of receiving the buyer's payment, subject to the applicable legal invoice due date. It is not an authorization for automatic seller suspension.

## 2. Commission eligibility and rate contract

A sale may enter a RINOVYX commission statement only when:
1. It is attributable to an eligible RINOVYX storefront/link under the approved attribution rule.
2. The order and its commercial terms are recorded in an immutable order snapshot.
3. The seller's receipt of the buyer's payment is recorded through the currently approved evidence/attestation workflow.
4. The category and applicable versioned commission rule are known.

V1 commission is category-based, not a universal flat rate. The applicable rate must be resolved from the approved, versioned category policy and snapshotted on the eligible order/assessment. A later policy change must not rewrite an existing assessment.

No generic 5% default, tenant-wide flat fallback, campaign-only eligibility requirement, or unapproved rate may be used as the live V1 commercial rule. If category, attribution, evidence, or rate resolution is missing or ambiguous, the assessment must fail closed and remain unresolved for review.

Commission is calculated from the approved sale-price basis, not seller profit. Seller discounts do not reduce the commission basis unless a later signed commercial policy explicitly says otherwise. Currency arithmetic uses integer minor units and a documented rounding rule. No implicit foreign-exchange conversion is allowed.

Returns, refunds, chargebacks, and disputes create linked adjustments. They do not rewrite the original order, assessment, statement, or ledger history. The seller agreement and jurisdiction-specific legal/accounting treatment must be approved before real collection.

## 3. Statements and collection timing

- Statements are grouped by the approved Asia/Tehran business-day rule and kept separate by currency.
- The seller's buyer-payment receipt confirmation must be recorded with its actor and database timestamp.
- The initial collection/follow-up interval is 24 hours from that recorded seller receipt, but the system must also respect the legally applicable invoice issue and due dates.
- If the 24-hour interval expires before the invoice is legally due, the collection item remains pending. It is not overdue merely because the internal follow-up interval elapsed.
- A submitted screenshot, payment reference, forwarded SMS, or seller-entered claim is not bank-confirmed proof of RINOVYX commission payment.
- Payment evidence and verification must remain separate from the submitter. Only an explicitly authorized reconciliation path may mark a payment verified.
- Partial, duplicate, excessive, pending, reversed, or ambiguous payments remain unresolved and cannot settle a statement.
- Reminders, if enabled, must be idempotent, respectful, and must not stop the seller's sales or customer fulfilment.

## 4. Suspension and service continuity — no automatic suspension in V1

Automatic suspension is NOT authorized in RINOVYX V1/V0.1.

- Expiry of the 24-hour follow-up interval does not automatically suspend a seller.
- A payment-verification outage, missing evidence, scheduler failure, disputed amount, or unresolved invoice due date is not proof of non-payment.
- Where the invoice is not yet legally due, keep the collection item pending.
- After the applicable due date, an overdue or disputed item may be escalated for manual finance review. Any decision must be made by an authorized human owner/admin under a documented procedure and recorded with reason, evidence, actor, and timestamp.
- No background worker, scheduler, route, or database trigger may automatically suspend or reactivate a V1 seller based solely on elapsed time or an unverified payment state.
- Seller dashboard access, existing customer orders, customer support, dispute handling, and seller fulfilment obligations must not be blocked by a finance reminder or pending review.
- Any future automated restriction requires a new explicit Founder decision, contract/legal review, and a separately tested policy revision.

The existing private suspension-related code is not an authorization to enable automated enforcement. Keep it inactive for V1 unless it is limited to the approved manual-review workflow.

## 5. Evidence, ledger, and technical controls

- Persist event instants in UTC and derive business dates using the IANA zone `Asia/Tehran`; do not hard-code a UTC offset.
- Keep currency totals separate; do not perform implicit FX conversion.
- Preserve immutable order snapshots, category-rate versions, commission assessments, statements, payment submissions, verification evidence, adjustments, and ledger entries.
- Use integer minor-unit arithmetic and stable idempotency keys.
- Enforce tenant scope with PostgreSQL RLS and least-privilege database roles.
- Keep audit events append-only and transactionally bound to the business operation.
- Fail closed on missing actor identity, ambiguous payment evidence, unknown rate/category, duplicate provider transaction identity, or persistence failure.
- No wallet custody, automatic deduction, payment initiation, customer-fund custody, or payout is part of V1.
- Manual finance review and low-cost evidence handling are preferred until a bank/provider feed is formally available and approved.

## 6. Bank reconciliation boundary

The Bank Melli integration remains disabled until the bank or an approved open-banking provider issues documented read-only transaction-feed access suitable for the account and commercial use.

A digital-signature certificate alone does not establish access to a transaction feed. Do not guess provider endpoints or authentication methods. Do not store bank passwords, OTPs, card details, private keys, or certificate PINs in Git or application logs.

Before activation, require a provider-specific adapter, authenticated final/posted transaction semantics, stable transaction identifiers, account binding, secret-manager provisioning and rotation, idempotency and adversarial tests, legal/provider review, independent security review, and separate Founder approval.

## 7. Approval boundaries

This policy authorizes design and private implementation of the V1 commission collection and manual finance-review workflow only. It does not authorize:
- production financial execution or real commission collection;
- external bank/provider activation;
- automated seller suspension or reactivation;
- public launch, deployment, merge, or live database migration;
- custody of customer funds, automatic deductions, transfers, or payouts.

Contract wording and jurisdiction-specific legal, tax, and accounting review remain required before real collection.

## 8. Acceptance criteria

1. Only eligible, attributable storefront-origin sales with resolved category/rate and approved payment evidence can be assessed.
2. The exact versioned category rate and commercial basis are snapshotted and immutable for each assessment.
3. Missing or ambiguous attribution, category, rate, or evidence fails closed.
4. No default flat 5% rate is silently applied.
5. The 24-hour follow-up interval is anchored to the database-recorded seller receipt event and does not override the legal invoice due date.
6. If the invoice is not legally due, the collection item remains pending.
7. No automatic suspension or reactivation occurs in V1/V0.1.
8. Payment verification is independent of the submitter and based on an approved evidence source.
9. Partial, duplicate, excessive, pending, reversed, or ambiguous payments cannot falsely settle a statement.
10. Refunds, returns, and chargebacks create linked adjustments without rewriting historical records.
11. RLS prevents cross-tenant reads and writes; financial transitions are idempotent and audited.
12. Bank reconciliation remains disabled until provider access and all activation gates are approved.
