# RINOVYX Settlement Runtime API — R0.1

**Status:** Draft — implementation review required  
**Branch:** `feature/rinovyx-settlement-runtime-mvp`  
**Scope:** Manual MVP commission assessment, daily statement close, payment claim and human verification

## Security boundary

All endpoints are mounted beneath the existing authenticated RINOVYX API router. The host must mount that router through the authenticated API app so session authentication and CSRF checks run first. Each operation independently resolves the authenticated principal, verifies active tenant membership, checks the `commission.read` or `commission.manage` permission, establishes transaction-scoped PostgreSQL RLS, and writes security audit events.

The current permission matrix reserves `commission.manage` for the tenant owner. Payment verification uses the separate `commission.payment.verify` permission, granted to owners and tenant administrators. The submitter and verifier must be different users; legacy submissions without a recorded submitter fail closed and must be resubmitted before verification.

## Endpoints

| Method and path | Permission | Purpose |
|---|---|---|
| `GET /commission/statements?tenantId=...` | `commission.read` | Read the latest 90 statements |
| `POST /commission/orders/:orderId/assess?tenantId=...` | `commission.manage` | Assess commission for a fulfilled, campaign-attributed order |
| `POST /commission/settlements/close?tenantId=...` | `commission.manage` | Close a past Tehran calendar day |
| `POST /commission/statements/:statementId/payment-submissions?tenantId=...` | `commission.manage` | Submit a manual bank-transfer claim |
| `POST /commission/payment-submissions/:paymentSubmissionId/verify?tenantId=...` | `commission.payment.verify` | Independently verify payment and settle the statement |
| `POST /commission/payment-submissions/:paymentSubmissionId/reject?tenantId=...` | `commission.manage` | Reject an invalid or unverifiable payment claim |

### Commission assessment

Request body:

```json
{ "salePaymentConfirmed": true }
```

The request represents a seller attestation that the customer's payment was received. It is not independent bank confirmation. Only fulfilled orders attributed to a campaign are eligible. The pilot uses the configured 5% default rate, integer minor units, and the order fulfillment instant's `Asia/Tehran` calendar date.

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

The verification endpoint accepts an empty JSON object. The rejection endpoint requires a non-empty `reason` (maximum 500 characters); a rejected claim leaves the statement unpaid and permits a new submission. Both actions are owner-authorized and must only be called after a human independently checks the bank transaction. In one tenant transaction it marks the submission verified, marks the statement settled, and appends a negative `settlement_verified` ledger entry. Repeated verification of an already-settled statement is idempotent.

## Financial and product limitations

- The current order schema does not expose separate tax, shipping, or delivery components. The current order total is therefore used as the eligible merchandise basis. This must be changed before those charges are introduced.
- The 5% rate remains a pilot default and requires final contractual/legal approval.
- Merchant owners cannot change commission rates through the tenant API. The self-service rate endpoint is intentionally unavailable; a merchant-specific flat override requires a signed agreement and a separately approved platform-controlled workflow. Until that exists, the 5% default remains authoritative.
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
