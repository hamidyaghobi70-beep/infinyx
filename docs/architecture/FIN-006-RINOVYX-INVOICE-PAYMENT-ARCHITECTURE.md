# FIN-006 — Invoice & Payment Architecture
**ID:** RINOVYX-FIN-006 | **Revision:** R0.1.0 | **Status:** DRAFT — DESIGN ONLY — RELEASE HOLD

## Purpose
Define common invoice identity and payment evidence while preserving ownership of subscription, AI and commission obligations.

## Invoice contract
Each invoice carries immutable invoice ID, store ID, billing domain, source obligation ID, line items, amount in integer minor units or exact decimal, explicit currency/display denomination, issue/due timestamps, pricing/contract snapshot, tax snapshot and status. The source domain owns invoice contents and lifecycle.

## Payment attempt
A payment attempt references exactly one invoice and includes internal attempt ID, provider name/reference, idempotency key, expected and observed amount/currency, status and reconciliation state. Do not store sensitive payment credentials.

## Event processing
- Authenticate provider events with provider-specific verification.
- Validate event identity, merchant account, invoice, amount, currency and ordering.
- Deduplicate by provider namespace and event ID.
- Treat timeout/ambiguity as UNKNOWN_OUTCOME.
- Reconcile provider status before finalization.
- Keep reversal/refund/chargeback distinct from success.
- Never activate subscription or settle commission from an untrusted browser redirect.

## Domain effects
A reconciled event is delivered to the owning domain. Subscription may activate a paid period; commission may settle its invoice. Effects are not interchangeable. AI top-ups, if ever offered, require a separately approved product/accounting rule.

## Acceptance
No cross-domain payment application; duplicate webhook idempotency; exact amount/currency match; unknown outcome quarantine; immutable evidence; audited correction.

## Open decisions
Provider, merchant/legal entity, methods, settlement currency, tax/invoice rules, refunds, chargebacks, partial payments and overpayments remain open.

## Non-authorization
No provider connection, credentials, checkout, collection, refund, payout or production operation is authorized.

## Repository implementation status (R0.1.1)

The reviewed code exposes platform finance endpoints to list settlement/payment submissions and verify or reject a seller-submitted payment. Verification and rejection are guarded by platform permissions and fresh MFA. The commission router intentionally disables tenant-facing verification/rejection.

This is a manual evidence-review workflow for commission settlement, not a generic payment gateway, checkout, provider webhook integration or cross-domain payment service. The subscription payment processor/reconciliation source is a separate dormant contract and is not wired to a provider or API. No general invoice/payment abstraction shared by subscription, AI and commission was identified as operational in this review.
