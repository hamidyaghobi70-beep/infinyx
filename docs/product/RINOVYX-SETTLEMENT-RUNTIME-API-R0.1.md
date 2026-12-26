> **SUPERSEDED — HISTORICAL DESIGN ONLY (2026-12-20).** This runtime API describes the earlier seller-remitted commission and manual finance-review model. It is not the current RINOVYX V1 payment contract. Current V1 uses a refundable buyer-paid 7% deposit to RINOVYX; the remaining 93% is paid directly to the seller; the deposit settles the seller's flat 7% commission only after buyer confirmation or expiry of the 2-hour objection window without a timely objection. A timely objection pauses settlement. Use `docs/product/RINOVYX-V1-FOUNDER-APPROVED-CURRENT-MODEL-2026-12-20.md` and `docs/architecture/RINOVYX-V1-COMMISSION-REVENUE-RECONCILIATION-CONTRACT.md` as current references. Do not activate old endpoints for deposit orders.

> **SUPERSEDED — historical reference only (2026-12-23).** This document describes the retired seller-paid commission / receivable / statement / settlement / suspension / dispute / adjustment model. It is not an active V1 product or implementation contract. The controlling model is the buyer-paid 7% platform deposit, recognized as RINOVYX revenue only after actual receipt is verified and `deposit_verified` is committed; the seller independently receives the remaining 93% directly from the buyer. Current finance operations are buyer-deposit verification and separately authorized platform-share refunds/revenue reversals. Do not revive the seller-remittance model from this historical document. See `docs/RINOVYX-V1-ENGINEERING-HANDOFF.md` and `docs/finance/RINOVYX-AUTOMATED-ACCOUNTING-AND-SETTLEMENT-DESIGN-001.md`.


# RINOVYX Settlement Runtime API — R0.1

**Status:** SUPERSEDED — historical API specification; not current V1  
**Branch:** `feature/rinovyx-settlement-runtime-mvp`  
**Scope:** Manual MVP commission assessment, daily statement close, payment claim and human verification

## Security boundary

All endpoints are mounted beneath the existing authenticated RINOVYX API router. The host must mount that router through the authenticated API app so session authentication and CSRF checks run first. Each operation independently resolves the authenticated principal, verifies active tenant membership, checks the `commission.read` or `commission.manage` permission, establishes transaction-scoped PostgreSQL RLS, and writes security audit events.

Tenant `commission.manage` is reserved for the store owner. Tenant roles do not receive platform finance permissions. Payment verification and rejection are platform-only operations: `platform_finance_verifier` may verify and `platform_finance_reviewer` may reject; each mutation requires fresh provider-verified MFA. The submitter and verifier/reviewer must be different users. Legacy tenant verification/rejection endpoints return a non-disclosing 404 and cannot mutate financial records.

## Endpoints

| Method and path | Permission | Purpose |
|---|---|---|
| `GET /commission/statements?tenantId=...` | `commission.read` | Read the latest 90 statements |
| `POST /commission/orders/:orderId/assess?tenantId=...` | `commission.manage` | Assess commission for a fulfilled, campaign-attributed order |
| `POST /commission/settlements/close?tenantId=...` | `commission.manage` | Close a past Tehran calendar day |
| `POST /commission/statements/:statementId/payment-submissions?tenantId=...` | `commission.manage` | Submit a manual bank-transfer claim |
| `POST /commission/payment-submissions/:paymentSubmissionId/verify?tenantId=...` | Disabled (404) | Legacy tenant verification; no financial mutation |
| `POST /commission/payment-submissions/:paymentSubmissionId/reject?tenantId=...` | Disabled (404) | Legacy tenant rejection; no financial mutation |
| `GET /platform/finance/settlements` | `platform.finance.settlement.read` | Read platform-wide settlement records |
| `GET /platform/finance/commission-reviews` | `platform.finance.settlement.read` | Read-only list of seller receipt events whose 24-hour review deadline has elapsed |
| `GET /platform/finance/payment-submissions` | `platform.finance.payment.read` | Read the pending reconciliation queue |
| `GET /platform/finance/payment-submissions/:paymentSubmissionId` | `platform.finance.payment.read` | Read one payment submission |
| `POST /platform/finance/payment-submissions/:paymentSubmissionId/verify` | `platform.finance.payment.verify` + fresh MFA | Independently verify a bank transfer |
| `POST /platform/finance/payment-submissions/:paymentSubmissionId/reject` | `platform.finance.payment.reject` + fresh MFA | Reject an invalid or unverifiable claim |

### Commission assessment

Request body:

```json
{ "salePaymentConfirmed": true }
```

The request represents a seller attestation that the customer's payment was received. It is not independent bank confirmation. Only fulfilled orders attributed to a campaign are eligible. The runtime requires an active, versioned commission-rate rule and uses integer minor units and the order fulfillment instant's `Asia/Tehran` calendar date. If no approved rate rule exists, the API returns `409 commission_rate_not_configured` and creates neither an assessment nor a ledger entry. No commission percentage has been approved by Founder; the earlier 5% figure is not an authoritative runtime default.

The assessment row and append-only `commission_assessed` ledger entry are written in the same tenant transaction. Existing assessments are returned idempotently. An order cannot be newly assessed after its daily statement has been closed.

### Daily close

Request body:

```json
{ "settlementDate": "YYYY-MM-DD" }
```

Only a past Tehran calendar date can be closed. Statements are grouped by currency. A transaction-scoped PostgreSQL advisory lock serializes assessment against close for the same tenant and settlement date. This prevents a concurrent or late assessment from being silently omitted after close.

The close endpoint is a manual owner operation. No background scheduler or worker is enabled by this PR.

### Payment claim and verification

Payment submission body:

```json
{
  "amountMinorUnits": "12345",
  "currencyCode": "IRR",
  "paymentReference": "optional bank reference",
  "evidenceNote": "optional note"
}
```

The submitted amount and currency must exactly match the closed statement's full amount due. Only one pending submission is accepted for a statement at a time. A submission is a claim, not proof of payment; this endpoint does not accept or interpret a receipt image.

The store-facing submission endpoint accepts the merchant's claim and evidence note only; it cannot verify receipt. The platform verification endpoint accepts an empty JSON object. The platform rejection endpoint requires a non-empty `reason` (maximum 500 characters); a rejected claim leaves the statement unpaid and permits a new submission. These actions are restricted to independent platform finance staff, checked against the submitter identity, and require fresh MFA. A human must independently reconcile the bank transaction before verification. In one PostgreSQL transaction the platform operation marks the submission verified, updates the statement, and appends the ledger and global audit entries. Repeated verification is idempotent.

## Financial and product limitations

- The current order schema does not expose separate tax, shipping, or delivery components. The current order total is therefore used as the eligible merchandise basis. This must be changed before those charges are introduced.
- No commission percentage is Founder-approved. A rate must be explicitly approved and recorded as an active, versioned rule before any assessment can be created. The earlier 5% figure is provisional documentation/test data only.
- The current implementation reads `orders.total_minor_units` as its calculation input. This is provisional code behavior, not an approved commission basis. Do not provision a rate rule until Founder approves the basis; if the approved basis differs, update the calculation and tests before enabling assessments.
- No merchant-facing or platform HTTP workflow currently provisions commission-rate rules. Do not insert a production rule manually without explicit Founder approval and a documented signed merchant agreement.
- Merchant owners cannot change commission rates through the tenant API. The self-service rate endpoint is intentionally unavailable. A merchant-specific flat rate requires a signed agreement and a separately approved platform-controlled workflow. Until a Founder-approved rate rule is recorded, commission assessment fails closed.
- The API does not hold customer funds, initiate transfers, integrate a payment provider, or operate a wallet.
- Refund/return financial adjustments are implemented in separate Draft PR #152, stacked on the dispute workflow. They remain unmerged and are not production-enabled. Payment rejection and service suspension/reactivation are implemented in separate runtime routes. Reminder delivery and a scheduled daily close remain unimplemented.
- A statement can be paid only by exact full amount in this MVP. Partial payments and overpayments are rejected.
- No production deployment or real financial operation is authorized by this draft.

## Verification required before approval

- Run all GitHub Actions checks on the exact PR head.
- Add PostgreSQL-backed integration tests for the complete assessment, close, submit, verify, rollback, RLS, idempotency and concurrent-close flows.
- Review the order-total eligibility basis with product/accounting before any real merchant pilot.
- Complete independent technical review, reconciliation coverage, and contractual/legal approval of refund and commission-adjustment treatment before charging live commissions.


## Financial adjustment and future-credit allocation

The adjustment API adds owner-reviewed financial correction without mutating historical statements. A proposal is tied to an approved dispute and capped by the assessment's remaining commission amount. `approved` does not affect the ledger. The explicit `posted` action appends a negative `commission_adjusted` ledger entry exactly once. At the next eligible daily close, posted credits are allocated FIFO within the same currency against that day's gross commission. The statement records the applied credit as a negative adjustment and its amount due is floored at zero; unallocated credit remains available for later statements. Settled and closed historical statements are never rewritten.

The MVP still requires human evidence review. It does not verify bank refunds automatically, calculate partial customer refunds, or transfer money. A proposal/approval/posting chain is a record of the merchant's commission correction, not proof of a customer refund.


## DEC-FIN-09 due-review queue addendum — 2026-12-13

The authenticated platform-finance API exposes `GET /platform/finance/commission-reviews`. It returns a privacy-minimized list of due seller payment-receipt events from the durable outbox, including the database receipt time, due time, order status, amount and currency. It does not label a receipt as unpaid, does not expose buyer contact data or receipt object keys, and does not mutate statements, payments, ledger entries or merchant access. The queue is a manual-review aid only. No worker, scheduler, automatic suspension or access restriction is activated in V0.1. Review acknowledgement/resolution workflow and operational notice delivery remain outstanding.


## Founder-approved V1 direct settlement boundary (2026-12-13)

This V1 contract is limited to RINOVYX's own revenue. Buyer purchase funds are paid directly by buyer to seller outside RINOVYX; the platform does not receive, route, hold, verify, refund or disburse those funds.

- Seller-side sale/payment-received records are seller attestations for commission accounting. They do not mean RINOVYX processed or independently verified the buyer's payment.
- Commission assessment creates the seller's obligation to RINOVYX from the approved immutable sale snapshot and applicable accepted policy.
- Merchant payment submissions in this runtime are payments of the merchant's own commission obligation to RINOVYX. Independent finance verification applies only to this platform-revenue payment, not to the buyer's purchase transfer.
- Subscription fees are a separate platform-revenue class and must not be mixed with commission statements or receipts.
- Keep all amounts as integer IRR in V1. No buyer-fund custody, seller payout, escrow, wallet, or buyer-payment provider integration is in scope.
- The existing 24-hour manual finance review rule, where applicable to seller commission obligations, does not authorize automatic suspension or growth-service restriction.
