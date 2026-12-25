# RINOVYX Commission Dispute Workflow R0.1

> **SUPERSEDED — historical reference only (2026-12-23).** This document describes the retired seller-paid commission / receivable / statement / settlement / suspension / dispute / adjustment model. It is not an active V1 product or implementation contract. The controlling model is the buyer-paid 7% platform deposit, recognized as RINOVYX revenue only after actual receipt is verified and `deposit_verified` is committed; the seller independently receives the remaining 93% directly from the buyer. Current finance operations are buyer-deposit verification and separately authorized platform-share refunds/revenue reversals. Do not revive the seller-remittance model from this historical document. See `docs/RINOVYX-V1-ENGINEERING-HANDOFF.md` and `docs/finance/RINOVYX-AUTOMATED-ACCOUNTING-AND-SETTLEMENT-DESIGN-001.md`.


> **HISTORICAL / SUPERSEDED FOR CURRENT V1 (2026-12-20).** This workflow attaches disputes to a legacy seller commission assessment. Current V1 objections/disputes attach to the buyer order and refundable deposit. A valid seller delivery notice starts a 2-hour buyer confirmation/objection window; a timely objection holds deposit release and commission settlement until authorized resolution. Unsuccessful orders require a full deposit refund and no commission is recognized. Do not use this old assessment-linked workflow as the current buyer dispute state machine. See the current-model contract and Issue #338.


- Document ID: RINOVYX-COMMISSION-DISPUTE-001
- Status: IMPLEMENTATION DRAFT — NOT APPROVED FOR PRODUCTION
- Branch: \`feature/rinovyx-dispute-workflow-mvp\`

## Implemented

- Tenant-isolated dispute cases linked to a specific commission assessment and, when already present, its daily settlement statement.
- Dispute reasons: cancelled order, refunded order, duplicate order, incorrect attribution, incorrect amount, or other.
- Submission requires a substantive description and may include an external evidence reference. The MVP does not store or verify uploaded files.
- One active dispute per assessment. A dispute submission places the assessment in \`disputed\` state and freezes the associated statement in \`disputed\` state; it does not erase or rewrite any financial ledger entry.
- Dispute submission is available to owner, admin, manager, and editor roles. Review is owner-only. A submitter cannot review their own case.
- Rejection restores the assessment and statement to their prior states only when no other active dispute still holds the statement.
- Approval leaves the assessment/statement frozen pending a separately authorized financial adjustment workflow.
- Every submission and review writes a security audit event. PostgreSQL RLS isolates cases by tenant.

## Financial boundary

Approval is not a posted adjustment and does not change the ledger, commission amount, or statement balance. No refund amount is calculated from an unverified claim. The separate Draft implementation in PR #152 creates an immutable adjustment proposal, requires owner approval and explicit posting, and applies only POSTED adjustments to future settlement statements. A rejected or merely approved adjustment does not change financial totals.

## Not implemented

- No automated refund, bank verification, payment provider, customer-money custody, or external evidence-file processing.
- No automatic dispute deadlines, notifications, arbitration, or legal adjudication.
- Financial adjustment posting and future-credit carry-forward are implemented in Draft PR #152; they are not merged or production-enabled.
- No production deployment, release, or merge.


## Financial adjustment runtime (PR #152)

- Adjustment proposals are available only for an approved dispute and must be raised by a different tenant member than the dispute submitter.
- One adjustment is allowed per dispute. The proposed amount is reserved against the assessment's remaining commission so concurrent proposals cannot over-credit the same assessment.
- Lifecycle is `proposed -> approved -> posted`. Approval is financially inert. Only POSTED appends a negative `commission_adjusted` ledger entry.
- The posting action is owner-authorized and requires an actor distinct from the proposal author. The owner independently confirms the refund/return evidence before approval and posting.
- Posted credit is allocated FIFO to future daily statements in the same currency. The allocation reduces that future statement's amount due without rewriting any earlier or settled statement. Unused credit carries forward.
- Statement balances remain non-negative; a credit larger than a future statement is partially allocated and the remainder stays available.
