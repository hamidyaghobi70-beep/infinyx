# RINOVYX — ZarinPal Subscription Billing Integration Boundary

**Document ID:** RINOVYX-ZARINPAL-SUBSCRIPTION-BILLING-002  
**Revision:** R0.1.2  
**Status:** IMPLEMENTATION DESIGN — SANDBOX ONLY — RELEASE HOLD  
**Related PR:** #179  
**Authority:** Founder decisions recorded through 2026-12-10

## 1. Purpose

This document defines the safe next integration boundary between the ZarinPal REST v4 client and the existing subscription payment processor. It does not publish offers, issue legal invoices, enable checkout, collect money, activate production subscriptions, or authorize a deployment.

## 2. Founder-approved subscription catalog

The following capacity bands supersede all older capacity drafts. Boundaries are inclusive and intentionally non-overlapping.

| Plan | Active products | Monthly price |
|---|---:|---:|
| Free (رایگان) | 0–3 | 0 toman |
| Base (پایه) | 4–30 | 448,500 toman |
| Professional (حرفه‌ای) | 31–100 | 1,048,500 toman |
| Commercial (تجاری) | 101–300 | 2,235,000 toman |
| Enterprise (سازمانی) | 301–1,000 | Custom quote |
| Special (ویژه) | More than 1,000 | Custom quote |

Additional catalog rules:

- There is **no free trial**. Do not implement or advertise any trial period.
- Product capacity is the maximum number of simultaneously active products per store. A product count must resolve to exactly one plan.
- The plan boundaries are: Free 0–3; Base 4–30; Professional 31–100; Commercial 101–300; Enterprise 301–1,000; Special 1,001 and above.
- The Founder changed the previous capacity bands. Do not retain the older Professional 31–150, Commercial 151–500, or Enterprise 501–2,000 bands.
- The previously approved monthly prices remain unchanged for Base, Professional, and Commercial: 448,500; 1,048,500; and 2,235,000 toman respectively. No new price was approved for Enterprise or Special; both require a custom quote and must not be assigned an inferred fixed checkout price.
- Prices are denominated and displayed in toman. Gateway requests use exact whole Rial amounts (1 toman = 10 Rial); convert using integer arithmetic only.
- The free plan is not a trial and must not expire automatically.
- Plan catalog versions and prices must be immutable once issued to an invoice. Changes apply only to a new effective version; existing invoices retain their original snapshots.

Until legal supplier identity, invoice requirements, tax treatment, and the effective catalog version are reviewed, these entries are approved product policy but remain non-purchasable in production.

## 3. Demo visibility and entitlement boundary

- Private visual plan preview is maintained separately in PR #178. It displays all six Founder-approved capacity bands, the approved fixed monthly prices, and custom-quote labels for Enterprise and Special.
- The selector in that demo is a local simulation only. It is not an entitlement grant and does not call billing or payment APIs.
- The authenticated runtime's current free-tier guard is updated separately in PR #171 to 3 active products for all current stores while paid entitlements remain unavailable. A client-side plan selection must never bypass this guard.
- Paid-tier capacity enforcement must be backed by persisted, tenant-scoped entitlement evidence before paid plans become purchasable. Do not infer paid capacity from UI state.

## 4. ZarinPal trust boundary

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

## 5. Persistence required before routes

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

## 6. Implementation sequence

1. Treat the Founder-approved catalog above as the current product-policy source of truth; propagate the exact capacity bands to all draft catalog/entitlement artifacts without changing the approved prices.
2. Finalize invoice and payment-attempt schema, including tenant isolation and uniqueness.
3. Implement repository methods for creating and reading a payment attempt and atomically claiming its verification.
4. Implement authenticated checkout creation from a server-issued invoice only.
5. Implement the public callback as a notification-only route that resolves the stored attempt and performs server-side verification.
6. Connect verified evidence to the existing atomic subscription payment processor.
7. Add tests for first callback, duplicate callback, concurrent callbacks, provider code 101 replay, amount mismatch, wrong merchant account, unknown outcome, missing attempt, cross-tenant isolation, and failed database transaction.
8. Run the full test suite and CI against the exact PR head. Then run sandbox end-to-end tests with a Founder-configured sandbox merchant ID.

## 7. Explicit non-authorization

This document does not authorize production plan publication, invoice issuance, production schema application, merchant credential storage outside a secret manager, paid sandbox testing, live payment, refund execution, subscription activation in production, merge, deployment, or public release.

**Disposition:** Continue implementation on the isolated PR branch. All customer billing and production financial operations remain disabled.
