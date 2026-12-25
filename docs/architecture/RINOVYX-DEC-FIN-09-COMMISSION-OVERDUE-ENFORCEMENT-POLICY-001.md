# RINOVYX — DEC-FIN-09 Commission Due, Overdue Review and Store Restriction Policy

> **SUPERSEDED — historical reference only (2026-12-23).** This document describes the retired seller-paid commission / receivable / statement / settlement / suspension / dispute / adjustment model. It is not an active V1 product or implementation contract. The controlling model is the buyer-paid 7% platform deposit, recognized as RINOVYX revenue only after actual receipt is verified and `deposit_verified` is committed; the seller independently receives the remaining 93% directly from the buyer. Current finance operations are buyer-deposit verification and separately authorized platform-share refunds/revenue reversals. Do not revive the seller-remittance model from this historical document. See `docs/RINOVYX-V1-ENGINEERING-HANDOFF.md` and `docs/finance/RINOVYX-AUTOMATED-ACCOUNTING-AND-SETTLEMENT-DESIGN-001.md`.


> **SUPERSEDED FOR V1 (2026-12-20).** This policy concerns overdue seller-paid commission. Under the approved V1 model, the buyer's 7% deposit settles the seller's 7% commission after successful delivery and buyer receipt confirmation. No 24-hour overdue commission process or automatic suspension applies.

**ID:** RINOVYX-DEC-FIN-09 | **Revision:** R0.1.0  
**Status:** FOUNDER APPROVED — POLICY ONLY — IMPLEMENTATION NOT AUTHORIZED  
**Scope:** V0.1 commercial policy and operational architecture proposal.

> This proposal does not authorize code changes, database migrations, payment-provider/bank connection, money movement, worker/scheduler activation, automatic store suspension, customer billing, publication, merge, release or deployment.

## 1. Purpose and governing principles

Define a fair, evidence-based process for collecting commission owed by a store after the store confirms receipt of customer payment. Preserve the intended 24-hour due period while preventing wrongful restriction caused by payment delays, disputes, duplicate evidence, provider uncertainty or background-job failure.

Principles:
- The 24-hour clock starts only from the authoritative database timestamp of the seller's immutable customer-payment receipt, not a client clock or order creation time.
- The commission obligation must already be validly assessed under the approved eligibility policy, effective store agreement and auditable order/payment evidence.
- A payment submission or screenshot is not settlement. Settlement requires trusted platform verification against the correct store, obligation, amount and currency.
- Disputed amounts and unresolved payment outcomes must not be treated as confirmed non-payment.
- Enforcement is separate from debt calculation and payment verification; no single event may silently perform all three.
- Store data and historical records are never deleted because of overdue commission.
- Any restriction must be proportionate, explainable, reversible and auditable.

## 2. Trigger, amount and clock

- Trigger: database-committed seller confirmation that the customer paid in full, recorded with database-owned `received_at` and immutable receipt evidence.
- Due time: `received_at + 24 hours`, evaluated using UTC timestamps. Display local time to the seller without changing the authoritative instant.
- A commission amount is collectible only when a valid commission assessment exists for the qualifying order under its effective agreement/rate snapshot.
- The seller's obligation amount and currency must match the statement/invoice and the verified payment instruction. Partial or mismatched payments remain outstanding only to the extent actually unpaid and must be represented explicitly.
- If assessment, rate, attribution, amount or currency is missing/conflicting, fail closed: do not create an enforceable due item; route to finance review.
- The clock must not restart because of repeated requests, duplicate receipt submissions or statement regeneration.

## 3. Proposed V0.1 lifecycle

`OBLIGATION_CREATED → PAYMENT_DUE → NOTICE_SENT → PAYMENT_SUBMITTED → VERIFYING → SETTLED`

Exception and overdue paths:
- `PAYMENT_DUE → DISPUTED → REVIEWING → RESOLVED`
- `PAYMENT_DUE → OVERDUE_REVIEW` when 24 hours pass without verified settlement or a valid dispute hold.
- `PAYMENT_SUBMITTED → UNKNOWN_OUTCOME` when the transfer/verification result cannot be established; retain evidence and do not infer settlement or non-payment.
- `OVERDUE_REVIEW → PAID_PENDING_VERIFICATION → SETTLED` after trusted verification.
- `OVERDUE_REVIEW → RESTRICTION_RECOMMENDED` only after manual review confirms a valid, undisputed, unpaid obligation and notice requirements are met.
- `RESTRICTION_RECOMMENDED → RESTRICTED` only under a separately approved operational authorization and auditable decision.
- `RESTRICTED → REINSTATED` after verified payment, successful appeal, correction of erroneous assessment or authorized exception.

Every transition records actor/service identity, tenant, obligation, reason, evidence, timestamp and policy version. No state is inferred from a missing webhook, failed worker or unverified seller screenshot.

## 4. Notice and seller communication

Recommended baseline for Founder approval:
- Show the obligation, source order, amount, currency, assessment reference, due timestamp and payment instructions in the seller finance area.
- Send a due reminder before expiry and a due-time notice. Exact reminder schedule and channels remain configurable pending delivery reliability and cost review.
- After expiry, notify the seller that the obligation is overdue and has entered manual finance review; do not claim the store is already suspended.
- Explain how to submit payment evidence, dispute an assessment, report a transfer issue and request review.
- Record delivery attempts and outcomes. Failed notification delivery does not erase the debt or prove the seller was notified; it blocks enforcement until required notice can be evidenced or an approved alternative notice process applies.

## 5. Disputes, partial payments and exceptions

- A seller may dispute attribution, order fulfillment, customer receipt, commission agreement/rate, calculation, refund/chargeback adjustment or payment matching.
- A timely dispute places the disputed amount into `DISPUTED` and pauses enforcement for that amount while evidence is reviewed. Any clearly undisputed remainder remains payable under the original due schedule unless finance authorizes a hold.
- Disputes require a reason, evidence reference and timestamp. Review must be performed by an authorized finance role distinct from the seller submitting the payment.
- Partial payment reduces the outstanding obligation only after verified matching; it does not settle the remainder.
- Chargeback/refund/cancellation adjustments must link to the original assessment and follow the separately approved append-only adjustment policy.
- If a payment is submitted but its outcome is unknown, mark `UNKNOWN_OUTCOME`; do not double-collect, double-settle or restrict the store solely because verification is delayed.
- Finance may grant a documented extension or waiver only through an authorized, reason-coded decision. Never rewrite the original due timestamp; record a separate extension/hold event.

## 6. V0.1 enforcement recommendation

**Recommended default: manual review only; no automatic suspension in V0.1.**

At 24 hours, the obligation becomes overdue and enters a review queue. The system may issue notices and surface the outstanding amount, but it must not automatically suspend the store, revoke all access, disable data export or delete data. A human finance reviewer may recommend a proportionate restriction only after confirming the obligation, notices, payment status, dispute state and seller identity.

Any future automated restriction requires a separate Founder decision and explicit operational authorization after evidence of reliable workers, idempotent processing, monitoring, dead-letter recovery, appeal handling, false-positive safeguards, reinstatement and tested rollback. The current outbox insertion is not proof that an enforcement worker is active.

## 7. Proportionate restriction and reinstatement

If a future separately approved policy enables restriction, prefer limiting only the commercial capability reasonably connected to the unpaid obligation. Preserve login, access to financial statements, payment submission, dispute/appeal, data export and access to existing store/customer/order records. Do not block seller access to evidence needed to resolve the debt.

Reinstatement occurs only after verified settlement, successful dispute resolution, correction of the assessment or an authorized exception. Record who reinstated, why, when and which restriction was lifted. Do not automatically reinstate based solely on an unverified transfer claim.

## 8. Operational controls and failure handling

- Use a durable outbox event keyed by obligation and due timestamp; duplicate delivery must not create duplicate notices, reviews or restrictions.
- A worker must claim jobs with leases, bounded retries and dead-letter/manual recovery. Missed or delayed execution must be observable and must never silently convert into suspension.
- Re-check current obligation balance, verified payments, dispute/hold status, store status and policy version immediately before any enforcement action.
- Payment verification and enforcement must be separate permissions and audit events.
- Require MFA/step-up for privileged payment verification, manual restriction and reinstatement.
- Monitor overdue queue age, notice delivery failures, unresolved UNKNOWN_OUTCOME, stuck outbox leases, duplicate events, restriction reversals and false-positive rate.
- Provide a kill switch and tested rollback/reinstatement runbook before any future automated enforcement.

## 9. Existing repository evidence and limitations

FIN-005 source review records that the commission receipt endpoint stores seller-attested customer payment with database-owned `received_at`; the due timestamp is derived as receipt time plus 24 hours; and the route inserts a durable suspension-evaluation outbox item. The route describes this work as dormant. Migrations 042–046 add outbox validation, claim, lease and recovery safeguards, but the reviewed source/scripts inventory did not establish an active worker or scheduler.

Commission statements, disputes, adjustments, payment submissions and platform-only verification/rejection routes exist. Payment submission is not self-verification; platform finance verification/rejection requires the platform permission boundary and fresh MFA. This evidence does not prove automatic suspension, live payment-provider settlement, notice delivery or an end-to-end appeal/reinstatement workflow.

## 10. Founder decision

**APPROVE:** approve the 24-hour clock and lifecycle principles, with V0.1 manual overdue review and no automatic suspension; require disputes/unknown payment outcomes to pause enforcement for the affected amount; require verified settlement and auditable reinstatement.  
**REVISE:** provide replacement clock, notice, dispute, grace or enforcement policy.  
**HOLD:** leave DEC-FIN-09 unresolved and block enforcement implementation design.

**Decision status: FOUNDER APPROVED (2026-12-10) — POLICY/ARCHITECTURE ONLY.**

## Founder approval record — 2026-12-10

**DEC-FIN-09: APPROVED.** Founder approved the 24-hour commission due clock based on the immutable, database-owned customer-payment receipt timestamp; overdue manual finance review and notice; no automatic store suspension in V0.1; dispute protection for the disputed amount; partial settlement only to the verified amount; and preservation of UNKNOWN_OUTCOME until reliable evidence resolves it. Future access restriction requires a separate Founder decision and operational authorization, valid notice, appeal, human review and reinstatement safeguards. Store data and records must never be deleted due to debt.

**Authorization boundary:** This is policy/architecture approval only. It does not authorize worker activation, automatic suspension, provider connection, money movement, code changes, migrations, publication, merge, release or deployment.
