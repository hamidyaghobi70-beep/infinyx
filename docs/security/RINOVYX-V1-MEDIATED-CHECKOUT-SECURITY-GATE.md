# RINOVYX V1 checkout and deposit security gate

**Current policy date:** 2026-12-23  
**Status:** POLICY UPDATED — IMPLEMENTATION AND LIVE-PAYMENT GATES REMAIN OPEN

## Current V1 money flow

- Buyer pays a 7% deposit to the designated RINOVYX account.
- After authorized manual payment approval is recorded, the deposit is immediately recognized as RINOVYX revenue. It does not wait for delivery or a two-hour buyer response.
- Buyer pays the remaining 93% directly to the seller.
- Buyer and seller agree directly on product, price, delivery, timing, inspection and return terms. RINOVYX does not set a universal delivery deadline or return period and does not mediate ordinary disagreements.
- If the goods are actually returned and the seller confirms receipt, RINOVYX records and manually executes the 7% deposit refund.
- The superseded delivery-notice, two-hour buyer objection, dispute-hold and seller-commission-settlement workflow is not part of current V1.

## Security controls that remain mandatory

1. Public order creation must validate published store, active product, quantity, currency, server-calculated amounts, current seller terms and request idempotency.
2. Buyer name, contact and delivery details remain encrypted and scoped to the exact tenant and order. They must not be copied into seller-visible CRM fields or exposed through public endpoints.
3. Seller and buyer APIs return only the minimum fields needed for their role. No cross-tenant access, token leakage, private notes, receipt evidence or unnecessary personal data.
4. Payment approval is a privileged, audited operation. A buyer declaration, transfer reference or uploaded receipt is not independent proof of receipt.
5. The application role must not write directly to the financial ledger. Payment approval, revenue recognition, seller return confirmation and refund completion use narrowly authorized, audited operations.
6. Payment approval and refund execution must be idempotent. Retries must not create duplicate revenue or duplicate refunds.
7. Keep immutable financial snapshots and append-only ledger events. Do not edit historical migrations or rewrite historical financial events to make them appear to follow the new policy.
8. Seller confirmation must refer to the exact order and record that the returned goods were actually received. A client-supplied arbitrary order ID or seller identity is not sufficient authorization.
9. Never store banking passwords, OTPs, private keys or unnecessary full card data. Mask account identifiers in logs and user-facing evidence.

## Verified implementation baseline — 2026-12-20

- Public storefront order creation currently creates a draft order and immutable deposit snapshots but returns payment_not_enabled. It does not accept real payment.
- Buyer contact data is stored in the encrypted private-contact table.
- The deposit quote uses the 700-basis-point amount and immutable order snapshots.
- The append-only deposit ledger denies direct application INSERT.
- Migrations 149/150 implement V7 policy publication, immediate revenue recognition and seller-confirmed return/refund ledger guards. The seller return API, platform refund-recording API, seller-panel confirmation button and restricted finance refund form are present in the working branch. The refund form records a transfer only after it has actually been made outside RINOVYX; it does not move money.
- Existing delivery-confirmation and two-hour settlement code/tests belong to the superseded model and must be reviewed before reuse. Do not simply re-enable old functions or restore broad PUBLIC execution.

## Required acceptance before live checkout

- Verify order and buyer ownership boundaries, tenant isolation and encrypted contact access.
- Run exact-head integration tests for authorized manual payment approval and immediate deposit revenue recognition.
- Run exact-head integration tests for seller confirmation of actual returned-goods receipt and the corresponding manually executed, auditable refund record.
- Verify idempotency, append-only audit events, retry safety and financial reconciliation.
- Complete legal/accounting/bank review and private staging end-to-end tests.

**Live payments, live refunds, production migrations, merge, release and deployment remain separately gated. This document does not authorize them.**
