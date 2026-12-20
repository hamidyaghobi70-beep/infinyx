# FIN-006 — Invoice & Payment Architecture

> **SUPERSEDED FOR V1 (2026-12-20).** This generic invoice/payment architecture predates the approved buyer-deposit model. V1 does not bill sellers separately for commission or run a seller commission invoice lifecycle. Use the current buyer-deposit contract and bank-feed due-diligence document.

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


## Iran currency representation decision gate (R0.1.2)

The existing money utility accepts ISO 4217 currency codes and derives minor-unit exponent from runtime currency metadata. Toman is the customer-facing denomination in the approved price baseline, not an ISO 4217 code. Before any catalog or invoice implementation, define one canonical persisted currency representation (recommended: IRR), preserve the exact conversion rule of 1 toman = 10 rials, and convert the approved toman price anchors to canonical integer minor units without floating-point arithmetic. Keep the original toman display amount and currency/denomination label in the immutable price snapshot so the customer-facing amount is not ambiguous. Do not invent or persist a non-standard currency code such as IRT as though it were ISO 4217. This is a design requirement, not a live currency configuration.


## Legal/tax readiness gate — DEC-FIN-10 proposal (R0.1.3)

The dedicated proposal is `docs/architecture/RINOVYX-DEC-FIN-10-LEGAL-TAX-INVOICE-POLICY-001.md`. Invoice design must distinguish (a) RINOVYX subscription/service supplier invoices, (b) RINOVYX commission invoices to stores and (c) each store's invoices to end customers. Each invoice must identify the legally responsible supplier and retain immutable tax/price/contract snapshots and linked corrections. Payment evidence and tax-system invoice acknowledgement are separate records. The applicability of Iran's Taxpayer System, VAT and electronic-invoice rules must be confirmed for the actual legal entity, taxpayer status and transaction types by a qualified Iranian tax adviser. No delegated invoicing for stores, tax integration, invoice issuance or payment operation is authorized by this design note.


## DEC-FIN-10 Founder approval record (2026-12-10) — POLICY ONLY

Founder approved the separation of subscription, commission and store-to-customer invoices; the rule that the legally responsible supplier issues each invoice; no delegated statutory invoicing for stores without legal review and separate authorization; no custody/escrow/split settlement/payout of store proceeds in V0.1; and mandatory written legal/accounting sign-off before commercial publication or financial activation. Iran-specific applicability remains unverified pending adviser review. No invoice issuance, tax-system integration, payment collection or money movement is authorized.
