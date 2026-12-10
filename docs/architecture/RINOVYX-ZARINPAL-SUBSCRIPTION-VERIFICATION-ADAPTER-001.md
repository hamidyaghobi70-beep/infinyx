# RINOVYX — ZarinPal Subscription Verification Adapter

**Revision:** R0.1.0  
**Status:** Draft implementation — private review only  
**Parent:** `feature/rinovyx-hybrid-revenue-architecture`

## Implemented in this branch

- Server-only ZarinPal REST v4 client for authority creation and exact-amount verification.
- Exact whole-Toman to whole-Rial conversion using integer arithmetic.
- A subscription verification boundary that accepts the authority from an untrusted browser callback only as a comparison value.
- The authority, tenant, invoice, provider account reference, and expected Rial amount are supplied by the caller from a previously persisted, tenant-scoped payment-attempt/invoice lookup.
- The provider is asked to verify the persisted authority against the persisted expected amount, never an amount supplied by the browser.
- A verified response returns typed evidence with IRR / exponent 0 and provider reference ID.
- An already-verified response is deliberately returned as reconciliation-required; it is not treated as a fresh activation event.
- Provider rejection, invalid attempts, and callback-authority mismatch fail closed.

## Explicitly not implemented

- Invoice creation or issuance. Paid offers remain draft and cannot yet produce an issued invoice.
- Mounting the payment-attempt repository in an authenticated checkout route.
- Authenticated checkout or callback HTTP routes.
- Conversion of browser callback parameters into tenant identity.
- Atomic handoff from a verified payment attempt into the existing subscription payment processor.
- Refunds, reversals, chargebacks, retries, or reconciliation workers.
- Merchant credentials, live provider connection, production database migration, deployment, or collection of money.

## Required next dependency

Before the adapter can be mounted, an approved tenant-scoped persistence layer must atomically bind each payment attempt to its tenant, issued invoice, exact IRR amount, provider account reference, authority, and idempotency key. The callback must resolve that persisted attempt using a server-side identifier, compare the callback authority, call this adapter, and persist the verification result before the existing subscription payment processor is invoked.

No legal invoice is issued by this branch. Migration 047 is code only and has not been applied. The authenticated checkout/callback routes and atomic attempt-to-processor handoff remain unimplemented. Commercial activation remains blocked pending legal/accounting sign-off, published plan/price/entitlement versions and provider onboarding.
