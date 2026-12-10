# RINOVYX — ZarinPal Subscription Billing Integration Boundary

**Document ID:** RINOVYX-ZARINPAL-SUBSCRIPTION-BILLING-002  
**Revision:** R0.1.0  
**Status:** IMPLEMENTATION DESIGN — SANDBOX ONLY — RELEASE HOLD  
**Related PR:** #179  
**Authority:** Founder decisions recorded through 2026-12-10

## 1. Purpose

This document defines the safe next integration boundary between the ZarinPal REST v4 client and the existing subscription payment processor. It does not publish offers, issue legal invoices, enable checkout, collect money, activate production subscriptions, or authorize a deployment.

## 2. Current subscription product decisions

The latest Founder direction supersedes conflicting older draft text in the repository:

- The free plan includes **3 active products**.
- There is **no free trial**. A free plan already provides an entry path; do not implement or advertise the older seven-day trial proposal.
- The first paid capacity band is **3–30 active products**.
- The next paid capacity band is **30–150 active products**.
- Larger capacities such as **500** and **2,000** products were discussed as possible higher tiers; they are not treated here as finalized purchasable offers.
- The repository's older monthly price anchors (Basic 299,000; Professional 699,000; Pro 1,490,000; Business from 3,900,000 toman) remain design-document values only. They must not be silently treated as the latest final prices or configured for checkout. The later agreed 50% pricing uplift must be reconciled against the Founder-approved price schedule before any immutable price version is created.
- Business remains quote/contract based; no fixed amount may be inferred from the starting anchor.

Until the exact final plan names, capacity boundaries, and price schedule are reconciled, plan catalog entries remain draft and non-purchasable.

## 3. ZarinPal trust boundary

The browser callback is an untrusted notification, not proof of payment.

1. Accept only a syntactically valid ZarinPal authority from the callback.
2. Resolve that authority to one persisted, server-created payment attempt. Never accept tenant ID, invoice ID, plan code, amount, currency, or success state from the browser.
3. Load the frozen invoice and payment-attempt snapshots from the database.
4. Verify server-to-server with ZarinPal using the exact original whole-Rial amount stored for that attempt.
5. Treat only a valid provider verification response for that authority and amount as payment evidence. A repeated/already-verified provider response may be reconciled only against the same persisted attempt; it must not create a second payment or entitlement.
6. Convert verified provider evidence into the existing `TrustedSubscriptionPaymentEvent` contract using canonical `IRR`, exponent `0`, and exact integer Rial amount. Do not pass Toman or floating-point values to the processor.
7. Run `processSubscriptionPayment` through a tenant-bound transaction. Invoice-paid state, payment-event state, subscription transition, and immutable audit event must remain atomic.
8. Duplicate callbacks must be idempotent. Conflicting authority reuse, amount mismatch, wrong merchant account, missing attempt, and cross-tenant references fail closed.
9. Provider timeouts or ambiguous outcomes remain `unknown_outcome`; do not mark paid, create a second charge, or activate an entitlement until authoritative reconciliation resolves the attempt.

The ZarinPal authority is the stable provider-side payment identity for this integration. It must be unique within the provider account namespace. Merchant credentials remain server-side secrets and must never be logged or returned to clients.

## 4. Persistence required before routes

The existing subscription payment processor and PostgreSQL unit-of-work are dormant contracts. The current schema artifact is explicitly a review-only SQL draft, not a migration. It does not yet provide a complete persisted checkout-attempt lifecycle.

Before mounting checkout or callback routes, implementation must provide:

- immutable offer/price/entitlement versions and approved effective windows;
- an issued invoice snapshot with explicit legal supplier and tax treatment;
- a payment-attempt record linked to exactly one tenant, invoice, provider account, expected Rial amount, authority, idempotency identity, and state;
- uniqueness for provider account plus authority, and for the internal idempotency key;
- durable states for pending, verification in progress, verified, rejected, and unknown outcome;
- tenant-scoped RLS/grants and append-only audit evidence;
- safe concurrency control so two callbacks cannot both finalize the same attempt.

No invoice may be issued until the legally responsible supplier, invoice type, tax treatment, and required Iranian invoicing obligations have been reviewed. No production database migration is authorized by this document.

## 5. Implementation sequence

1. Reconcile the current Founder-approved plan names, capacities, and final monthly/period prices; retain the free-plan/no-trial decision.
2. Finalize invoice and payment-attempt schema, including tenant isolation and uniqueness.
3. Implement repository methods for creating and reading a payment attempt and atomically claiming its verification.
4. Implement authenticated checkout creation from a server-issued invoice only.
5. Implement the public callback as a notification-only route that resolves the stored attempt and performs server-side verification.
6. Connect verified evidence to the existing atomic subscription payment processor.
7. Add tests for first callback, duplicate callback, concurrent callbacks, provider code 101 replay, amount mismatch, wrong merchant account, unknown outcome, missing attempt, cross-tenant isolation, and failed database transaction.
8. Run the full test suite and CI against the exact PR head. Then run sandbox end-to-end tests with a Founder-configured sandbox merchant ID.

## 6. Explicit non-authorization

This document does not authorize plan publication, trial activation, invoice issuance, production schema application, merchant credential storage outside a secret manager, paid sandbox testing, live payment, refund execution, subscription activation in production, merge, deployment, or public release.

**Disposition:** Continue implementation on the isolated PR branch. All customer billing and production financial operations remain disabled.
