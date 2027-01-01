> **JANUARY 2027 SUPERSESSION NOTICE — HISTORICAL SECURITY AUDIT.** This document records the earlier mediated buyer-deposit checkout and its security gates as inspected in December 2026. Those findings remain historical evidence about legacy code and must not be treated as authorization for the current product model. The current V1 buyer pays the seller directly; RINOVYX's 7% is seller-paid at seller acceptance, and RINOVYX-funded buyer credit is separate. Revalidate all routes and permissions against current main before reuse; preserve fail-closed and tenant-isolation safeguards. See draft [PR #429](https://github.com/hamidyaghobi70-beep/infinyx/pull/429).

# RINOVYX V1 mediated checkout: security implementation gate

Status: design gate only. This document does not enable checkout, apply a migration, or authorize deployment.

## Verified current behavior (2026-12-20)

- `POST /api/public/storefront/orders` calls the encrypted deposit-order-intent function and creates a draft order plus immutable deposit snapshots. The response remains `payment_not_enabled`; no real payment is accepted and no bank verification or ledger event is fabricated.
- Migration 109 stores storefront buyer contact in the encrypted private-contact table; it does not place buyer PII in seller-visible CRM fields.
- The deposit quote and order-intent paths now enforce the unified 700-basis-point rate and calculate 7% once on the complete merchandise subtotal. Per-line amounts are cumulative allocations whose sum equals the order-level deposit.
- Migration 080 revoked the historical public buyer receipt-confirmation and order-status functions. Migration 108 establishes the append-only deposit ledger and intentionally denies direct application INSERT.
- Platform-share recognition is database-blocked until delivery and buyer receipt confirmation; it is also blocked while a cancellation, return or complaint case is open/responded. Recognition serializes against buyer case creation using the order row lock.
- No authenticated buyer-to-order ownership binding, buyer receipt append function, independent bank verification path or real refund executor is currently available. Payment remains fail-closed.

## Historical architecture for the earlier mediated buyer-to-seller checkout (superseded)

1. **Separate buyer identity from seller CRM.** Public checkout must not create a seller-visible `customers` record containing buyer PII. Store buyer name/contact/delivery instructions in a dedicated private table keyed by tenant and order. The table must have forced RLS, no seller-role SELECT grants, no public direct table grants, and narrowly scoped SECURITY DEFINER functions.
2. **Seller order projection.** Seller order list/detail APIs must return only the operational fields needed to prepare and dispatch the order. They must not join or serialize buyer name, email, phone, address, private notes, bearer tokens or receipt evidence. Seller notes must remain distinct from buyer instructions.
3. **Buyer-authorized status.** Generate a cryptographically random high-entropy bearer token once, persist only its hash, return the raw token only to the buyer once, rate-limit status lookups, set `Cache-Control: no-store` and `Referrer-Policy: no-referrer`, and return only the allowlisted status projection.
4. **Terms evidence.** Require the current buyer terms version and explicit acceptance at submission. Persist version and timestamp atomically with the order. The UI must show payment, delivery, cancellation, return, complaint, privacy and party-responsibility rules before consent.
5. **Atomic stock and order creation.** Validate published store, active product, quantity, currency, commission policy acceptance, terms and stock within a single database transaction. Lock product rows consistently. Do not decrement stock at mere draft submission unless an explicit expiring reservation policy is designed and tested. Confirmation must reserve/decrement once; cancellation must release/restore once; repeated requests must be idempotent.
6. **Seller receiving account verification.** The seller must register a receiving account through a restricted onboarding flow. Account ownership and beneficiary details must be independently verified before payment instructions are shown to a buyer. The platform must preserve the verified account version shown for each order; later account changes cannot silently rewrite an existing order's payment instructions. Unverified accounts fail closed and cannot accept mediated checkout.
7. **Payment evidence is not verification.** Buyer-uploaded receipt evidence must be stored privately and associated with the order. Its state must remain `submitted/unverified` until an independent, authoritative bank/payment-provider verification occurs. Never label an uploaded receipt or seller assertion as verified payment.
8. **No direct buyer-seller contact.** The product must not expose either party's private contact information to the other. Any operational message relay must be platform-mediated, logged, rate-limited and must not reveal direct contact details.
9. **Abuse and privacy controls.** Apply request-size limits, schema validation, rate limiting, idempotency, token expiry/revocation, audit events without PII, retention/deletion rules, and safe error responses that do not reveal whether a private order exists.

## Required automated acceptance tests

- Public submission rejects malformed/unknown fields, invalid quantities, unpublished stores, inactive products, missing terms acceptance and unclassified commission categories.
- Public submission never writes buyer PII to `customers`; seller customer list and seller order APIs cannot retrieve private buyer details, including by guessed order/customer IDs.
- Tenant A cannot read or mutate tenant B's private buyer records or receipt evidence.
- Raw bearer token is never persisted or logged; only its hash is stored. Status response contains an explicit allowlist and no buyer/seller contact data or payment-verification assertion.
- Concurrent confirmation of the same order reserves stock exactly once. Concurrent orders cannot oversell tracked inventory. Cancellation releases a reservation exactly once.
- Buyer receipt upload is private, size/type limited, malware-scanned where supported, and remains unverified until authoritative verification.
- Terms version and acceptance timestamp are committed atomically with order creation.
- Every error path rolls back all writes; retry with the same idempotency key cannot create duplicate orders, customers, evidence or stock movements.
- Full browser tests cover mobile buyer checkout, seller order preparation/dispatch, buyer status lookup, complaint flow and privacy controls.

## Historical release gate for the earlier checkout model (superseded)

The earlier checklist below is retained for audit history only. The authoritative current deposit-model gates are listed in the buyer receipt confirmation section and the current order/deposit flow document. Do not deploy, migrate a production database, collect real customer data, or accept real payments as part of this work without separate Founder approval.


## Historical founder decision — direct settlement (2026-12-13; superseded on 2026-12-20)

The following decision described an earlier direct-settlement architecture. It was superseded by the Founder decision on 2026-12-20: buyer pays a 7% deposit to RINOVYX, seller receives the remaining merchandise amount directly, and the deposit settles the seller's 7% commission only after successful delivery and buyer receipt confirmation. The bullets below are historical context only and MUST NOT be treated as the current V1 payment model.

Approved V1 behavior:
- Buyer pays seller directly outside RINOVYX.
- RINOVYX does not receive, route, hold, verify, refund or disburse buyer purchase funds.
- Seller is responsible for buyer payment confirmation, delivery, returns and refunds.
- RINOVYX records seller-reported sale facts and calculates its own commission; sellers pay RINOVYX commission separately.
- RINOVYX may receive its own subscription fees directly.
- No buyer receipt upload, seller bank-account verification, buyer payment provider, escrow, seller payout or mediated payment checkout is required for V1.
- Any storefront order endpoint remains disabled until re-scoped as an enquiry/order-intent or seller-side sale-recording capability with privacy, consent, abuse and idempotency tests. It must not accept or imply payment to RINOVYX.

All prior requirements in this historical document for verified seller receiving accounts, authoritative buyer-to-seller payment provider events, buyer receipt upload, mediated payment, or seller payout are superseded for V1. Security requirements for tenant isolation, least privilege, privacy, auditability, input validation, idempotency and safe failure remain applicable.
## Buyer receipt confirmation and ownership gate (deposit model)

The deposit model requires buyer confirmation after seller delivery. The current repository does **not** yet provide a safe authenticated buyer-to-order binding for the new encrypted deposit order-intent flow:

- Migration 109 creates an anonymous storefront order and stores buyer contact only as encrypted private contact data. It does not bind the order to an authenticated buyer principal or issue a new verified buyer session.
- The OIDC/web-session identity model creates trusted internal user principals, but no verified buyer contact-to-order ownership association is present in this flow.
- The historical receipt confirmation function and legacy public order status function were explicitly revoked in migration 080 for the then-current direct-settlement model. They must not be re-enabled by restoring broad PUBLIC execution.
- The existing buyer case API expects a high-entropy order token, but the new deposit order-intent function does not currently provision a token for the order. The old token table/function is not an adequate substitute for verified buyer identity.
- The deposit ledger intentionally revokes direct application INSERT. A narrowly authorized append function for buyer receipt events is not yet available.

Before enabling receipt confirmation, implement an approved buyer verification channel (for example, provider-backed OTP to a contact address verified for that order), bind its successful challenge to the exact tenant and order, and issue a short-lived, revocable buyer session/capability. The raw challenge or session secret must never be returned before verification, persisted, or logged. The API must reject seller/admin principals, verify order ownership server-side, require delivered state, enforce idempotency, and append only a buyer_receipt_confirmed event through a narrowly scoped database function. A client-supplied user ID, order ID, OTP event ID, identity reference, or arbitrary bearer token is not proof of ownership.

The receipt-confirmation and platform-share recognition path must serialize with buyer case creation. Any open or responded cancellation, return, or complaint case blocks recognition. Refunds before commission recognition are supported by the ledger; refunds after recognition are deliberately blocked until a versioned commission-reversal and buyer-refund workflow is implemented, so the platform cannot refund the buyer while leaving its recognized commission unreversed. Direct ledger writes remain denied to the application role; bank verification, refunds and platform recognition require separate trusted append paths.

Until provider-backed buyer verification, order ownership, the append function, dispute/refund behavior, and end-to-end tests are complete, the buyer receipt confirmation endpoint and real-money checkout must remain fail-closed.
