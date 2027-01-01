> **JANUARY 2027 SUPERSESSION NOTICE — LEGACY ORDER FLOW.** This document contains useful historical storefront/order-intent security details, but its V3 seller terms, buyer-deposit/payment-receipt gates and legacy commission consumers do not implement the January 2027 seller-paid 7% commission-at-acceptance contract. Do not reuse `deposit_verified`, buyer receipt evidence or the old deposit gate as current commission/payment proof. Preserve historical order/contact evidence and review each non-financial component before reuse. Current target/gaps: draft [PR #429](https://github.com/hamidyaghobi70-beep/infinyx/pull/429).

# RINOVYX V1 — Independent Storefront Subdomains

## Address model

Each store receives one unique, lowercase slug and is served at:

`https://<store-slug>.rinovyx.ir`

The slug is tenant-owned, unique, and cannot use platform-reserved labels such as `www`, `app`, `api`, or `admin`. The resolver uses the direct HTTP Host header only; it does not trust forwarded-host headers or infer tenant identity from request data.

## Implemented application paths

- Seller reads and saves a draft storefront slug through `GET /api/store/storefront` and `PATCH /api/store/storefront`.
- Seller explicitly accepts the immutable pilot commission policy through `GET /api/commission/policy` and `POST /api/commission/policy/accept`.
- Seller publishes only after a slug, store currency, policy acceptance, and at least one active, categorized product exist.
- Seller can unpublish the storefront; this returns it to draft without deleting its slug.
- Public page: `GET /` on the assigned store subdomain.
- Public catalog API: `GET /api/public/storefront`.
- Public order request: `POST /api/public/storefront/orders`.
- Public order requests are created as seller-review drafts, with customer contact and item price/category/policy snapshots. They do not confirm a sale, collect buyer funds, or create a commission assessment.
- Seller order records expose `orderOrigin=storefront` so public requests are distinguishable from orders manually entered in the seller panel. `orderOrigin` describes the order transport path; it is not proof of acquisition ownership. Acquisition provenance is a separate dimension and must follow the ADR linked below.
- Commission assessment for storefront orders uses the category rate frozen on each order item and reconciles each item against OFG-02 financial allocations and payment receipt evidence.

## Public order rules shown to buyers

The storefront must identify the submission as a request, not an accepted order or payment. Contact rules depend on acquisition provenance, not merely on the fact that an order used the storefront. For a verified seller-owned acquisition, the seller may continue direct communication through the seller's own channel, subject to applicable consent and privacy requirements; the storefront must not imply that this relationship is universally blocked. For a RINOVYX-agent or RINOVYX-platform acquisition, RINOVYX mediates buyer communication, order updates, support, complaints and follow-up, and the seller must not receive buyer private contact details. Unknown or conflicting provenance uses the more protective mediated posture. See `docs/architecture/RINOVYX-ACQUISITION-PROVENANCE-AND-CONTACT-MEDIATION-ADR-001.md`. The buyer may pay the seller directly only through verified seller receiving instructions presented in the RINOVYX flow; RINOVYX does not custody buyer funds. The seller remains responsible for product claims, final pricing, receiving customer payment, fulfillment, returns, refunds and after-sales service.

## Required hosting configuration — not yet applied

1. Set `RINOVYX_BASE_DOMAIN=rinovyx.ir` in the Render service environment.
2. Add the wildcard custom domain `*.rinovyx.ir` to the intended Render web service and complete its domain verification.
3. At the authoritative DNS provider for `rinovyx.ir`, add the wildcard record Render specifies for that service. Do not guess the target hostname; use the exact value shown by Render.
4. Confirm Render has issued TLS coverage for wildcard store subdomains.
5. Verify the apex domain, `www`, `api`, and one test store subdomain independently.

No DNS record, Render custom domain, production environment variable, migration, deploy, or live store has been changed by this PR.

## Database changes awaiting release approval

- Migration 051 adds unique storefront slug and draft/published/suspended lifecycle fields plus a restricted public-read function.
- Migration 052 adds a transactional public order-request function. It creates a customer and a draft order with immutable item price/category/commission-policy snapshots.
- Migration 053 separates OFG-02 financial calculation version from the commission algorithm version, allowing category commission evidence to reconcile without rewriting financial snapshot provenance.

These migrations have not been executed against production.


## Checkout activation blockers — reaffirmed 2026-12-13

Public order submission remains fail-closed with `503 mediated_checkout_not_ready`. It must not be enabled until all of the following are implemented and verified in private staging:

1. Platform-mediated buyer/seller communication and delivery-information exchange with no direct contact disclosure.
2. Seller receiving-account onboarding, ownership verification and versioned payment instructions; unverified account details must never be shown to buyers.
3. An authoritative, independently verifiable source for customer-to-seller payment confirmation. An uploaded image or seller assertion alone is not verification.
4. Idempotent buyer order submission and recoverable buyer access token delivery.
5. End-to-end receipt evidence upload, status, review and secure retrieval tied to the same buyer-authorized order.
6. Full cancellation, return, refund, complaint, inventory and privacy acceptance tests.

No public checkout, real payment collection or production activation is authorized by this document.


## Founder-approved V1 direct settlement override (2026-12-13)

This decision supersedes older mediated-checkout and verified-seller-bank-instruction language in this document.

- The storefront is a catalog and enquiry/order-intent surface; it does not collect or process product payments.
- Buyer and seller agree and settle the product transaction directly, outside RINOVYX. The seller owns all payment collection, confirmation, delivery, cancellation, returns and refunds.
- RINOVYX records only the sale facts needed for commission calculation and audit, with clear seller-reported provenance. It does not verify or guarantee buyer-to-seller payment.
- Seller commission payments and subscription fees are the only payment classes payable to RINOVYX. They are platform revenue, not customer purchase funds.
- Do not display unverified seller bank details as platform-approved instructions. Do not create buyer receipt upload or buyer-payment verification as a V1 launch dependency.
- The existing public order endpoint's fail-closed response remains in place until its behavior is re-scoped and tested as a non-payment enquiry/order-intent path. Do not enable it merely by removing the 503.
- The seller receiving-account onboarding, buyer payment verification, buyer receipt handling, seller payout and mediated buyer/seller payment flow described in superseded sections are not V1 requirements under this decision.


## V1 direct-settlement order-intent implementation (2026-12-13)

The public `POST /api/public/storefront/orders` endpoint now records a non-payment seller-directed order intent. It requires the buyer to accept direct seller settlement and separately consent to sharing the submitted name/contact details with that seller. The server validates selected active products, quantities, stock, the seller's accepted V3 terms and a request idempotency key. The database creates a draft storefront order and immutable product/category/commission-policy snapshots. Buyer contact and shipping details remain unavailable to seller accounts until the order is confirmed or fulfilled; cancelled and draft orders never disclose these fields.

This endpoint does not initiate payment, receive buyer funds, create buyer receipt evidence, issue a buyer receipt token, or trigger a platform financial review. The buyer pays the seller directly outside RINOVYX. Seller confirmation, fulfilment and seller-reported payment attestation remain distinct subsequent actions. The current rate limiter is process-local and is not suitable for multi-instance public production; a shared limiter is still a release requirement.


## Seller-reported payment evidence UI — 2026-12-19

The seller panel now exposes an explicit action for a fulfilled storefront order to record the seller's assertion that the buyer paid directly under their agreement. The action is gated by `order.payment.receipt.record`, requires an explicit confirmation, uses a stable order-scoped idempotency key, and is hidden after the immutable receipt event exists. Order reads expose only a boolean receipt-recorded indicator; they do not expose payment evidence to public users.

This is a seller attestation only. It is not independent bank verification, and the interface states that distinction. The event is append-only and must not be represented as a verified payment guarantee by RINOVYX.

Buyer purchase confirmation remains a separate optional corroboration event and is not implemented in the current direct-settlement order-intent flow: migration 079 intentionally does not issue buyer receipt/access tokens. If buyer confirmation is retained as a pilot requirement, a secure token-issuance, delivery, revocation and buyer-authorized confirmation flow must be designed and tested before implementation. Do not add an unauthenticated order-ID-only confirmation endpoint.



## Seller-social referral requirement for direct order requests — 2026-12-19

For the 10-store pilot, the public storefront remains browseable from any source, but its direct seller order form is shown only after the buyer opens the store through an active tracked `seller_social` link and the server issues a short-lived proof. The raw proof is kept in page memory only. The API rejects missing or malformed proof before encrypting or writing buyer data; PostgreSQL migration 106 further restricts proof issuance to the seller-social channel and atomically validates and consumes it in the order trigger. Missing, expired, disabled, wrong-channel, replayed or concurrently consumed proof aborts the order transaction.

The buyer-facing gate asks visitors arriving through marketplace discovery or a plain storefront address to request the seller's tracked social link. No buyer contact is disclosed for those visits through the direct order flow. The existing independent shipping-details consent and the immutable seller-owned acquisition gate for buyer contact remain in force.

Release acceptance must cover: (1) plain URL and marketplace-origin visit can browse but cannot see or submit the order form; (2) active seller-social tracked link reveals the form after proof issuance; (3) missing/malformed/expired/disabled/reused proof is denied at the API/database boundary; (4) valid proof is consumed once with the order and produces seller-owned acquisition evidence; (5) buyer contact remains unavailable for unknown provenance; (6) draft and cancelled orders disclose neither buyer contact nor shipping details; (7) confirmed/fulfilled orders expose buyer contact only with seller-owned provenance and consent; (8) shipping address disclosure still requires its separate explicit consent. CI and a real PostgreSQL migration/integration run are required; migration 101 must not be run in production as part of this code-only change.
