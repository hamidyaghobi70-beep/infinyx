> **JANUARY 2027 SUPERSESSION NOTICE — LEGACY COMMISSION CREDIT ONLY.** This PR #152 design posts adjustments against legacy seller commission assessments and explicitly does not execute buyer refunds. It does not define the current narrow seller commission reversal exception, RINOVYX-funded buyer-credit restoration, seller redemption receivable reversal or mixed-tender refunds. Preserve its immutable adjustment/idempotency concepts only after review; do not use it as the current refund or wallet contract. See draft [PR #429](https://github.com/hamidyaghobi70-beep/infinyx/pull/429).

> **HISTORICAL / NOT THE CURRENT V1 REFUND WORKFLOW (2026-12-20).** This PR #152 design records commission credits only and explicitly does not execute or verify buyer refunds. Current V1 orders use a refundable 7% buyer deposit that settles the seller's commission only after successful delivery; unsuccessful orders require a full deposit refund. Do not use this commission-only adjustment design as the buyer deposit refund/dispute workflow. Current authority: `docs/product/RINOVYX-V1-FOUNDER-APPROVED-CURRENT-MODEL-2026-12-20.md`; delivery objection implementation: Issue #338.

> **HISTORICAL TECHNICAL DESIGN — NOT THE CURRENT V1 REFUND WORKFLOW (2026-12-20).** This PR #152 artifact posts commission credits against legacy seller commission assessments; it does not initiate or verify buyer deposit refunds. Current V1 uses a buyer-paid refundable 7% deposit, with settlement held through the seller delivery notice and 2-hour buyer objection window. Full/partial returns, deposit refunds and commission reversals must follow separately versioned rules; do not infer pro-rata treatment from this document. See the current-model contract and canonical decision register.

# RINOVYX Financial Adjustment Runtime R0.1

- Document ID: RINOVYX-FINANCIAL-ADJUSTMENT-001
- Status: IMPLEMENTATION DRAFT — NOT APPROVED FOR PRODUCTION
- PR: #152
- Branch: `feature/rinovyx-financial-adjustment-mvp`

## Purpose

Record a commission correction after an approved merchant dispute without rewriting historical financial records. This workflow records commission credits only; it does not initiate, verify, or custody customer refunds.

## Lifecycle and authority

| State/action | Permission | Financial effect |
|---|---|---|
| Proposed | `commission.adjustment.propose` (admin, manager, editor, owner) | None |
| Approved | `commission.manage` (owner only) | None |
| Posted | `commission.manage` (owner only) | Append one negative `commission_adjusted` ledger entry |

The dispute submitter cannot propose the adjustment. The proposal author cannot approve or post it. An owner reviews the proposal and performs the posting action. Approval and posting are separate requests. The adjustment is idempotent and its ledger entry is protected by a unique idempotency key.

Only an approved dispute is eligible. One adjustment is allowed per dispute. The amount must be positive and cannot exceed the remaining assessed commission for that assessment; outstanding proposed, approved, and posted adjustments reserve that amount.

After successful posting, the dispute moves to the terminal `adjusted` state and its assessment/statement hold is released to the prior operational state. The posting does not rewrite a prior statement's amount due.

## Future statement credit

A posted adjustment creates an available credit in the same currency. During a later daily close, available credits are consumed FIFO and allocated to that new statement. The statement records a negative adjustment and a non-negative amount due. If the credit exceeds the statement's gross commission, only the required portion is allocated; the remainder carries forward. A credit is never applied across currencies.

Settled or previously closed statements are not rewritten. A posted credit that arrives after a statement is closed applies only to a subsequent statement.

## API

- `GET /commission/adjustments?tenantId=...`
- `POST /commission/disputes/:disputeId/adjustments?tenantId=...`
- `POST /commission/adjustments/:adjustmentId/approve?tenantId=...`
- `POST /commission/adjustments/:adjustmentId/post?tenantId=...`

All routes require the authenticated API mount, active tenant membership, operation-level authorization, tenant transaction/RLS, and security audit recording.

## Boundaries

- The proposal's reason and amount are merchant-entered data; uploaded evidence and bank refunds are not independently verified by this API.
- A posted adjustment is a commission credit, not a transfer of money to the merchant or customer.
- No wallet, payment provider, auto-collection, payout, scheduler, production deployment, or release is introduced.
- No commission percentage has been approved by Founder. The earlier 5% figure is provisional only; commission assessment must remain disabled until an approved rate is recorded as a versioned rule. Contractual refund treatment also requires Founder and legal/accounting approval.
