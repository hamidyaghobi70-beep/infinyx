# RINOVYX V1 — Independent Storefront Subdomains

> **CURRENT V1 OVERRIDE (2026-12-23):** Any earlier wording below about seller commission, RINOVYX not receiving buyer funds, platform mediation, or a universal delivery/objection deadline is superseded. Current model: buyer pays a 7% deposit to RINOVYX; after manual approval it is immediately RINOVYX revenue. Buyer pays the remaining 93% directly to the seller. Buyer and seller agree directly on delivery, inspection and returns. If goods are actually returned and the seller confirms receipt, RINOVYX refunds the 7% deposit. Database revenue recognition, seller-return confirmation and manual refund-recording paths are implemented in migrations 149/150 and the working APIs. Payment remains disabled until exact-head end-to-end tests, bank/legal review and staging acceptance are complete.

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
- Public order requests remain drafts until the 7% buyer deposit is received and manually approved; only then may the order be confirmed and the minimum order-scoped contact details be released. The current implementation keeps payment disabled and does not yet execute this live-money transition.
- Seller order records expose `orderOrigin=storefront` so public requests are distinguishable from orders manually entered in the seller panel. `orderOrigin` describes the order transport path; it is not proof of acquisition ownership. Acquisition provenance is a separate dimension and must follow the ADR linked below.
- The current policy snapshot is a flat 7% buyer deposit across the eight V1 categories. It is not seller commission. The remaining 93% is paid directly by the buyer to the seller at the time and by the method they agree.

## Public order rules shown to buyers

The storefront identifies the initial submission as an order request until the 7% deposit is verified. Once verified, the order may be confirmed and the minimum order-scoped contact details are released. Buyer and seller agree directly on product, final price, delivery, inspection and return conditions. RINOVYX does not set a universal delivery deadline or mediate ordinary disagreements. The seller remains responsible for product claims, quality and fulfilment. RINOVYX's limited return commitment is to refund the 7% deposit after actual return and seller confirmation of receipt.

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
6. Seller-confirmed return and manual deposit-refund tests, inventory and privacy acceptance tests; ordinary buyer-seller disputes remain outside RINOVYX.

No public checkout, real payment collection or production activation is authorized by this document.


## Founder-approved V1 direct settlement override (2026-12-13)

This decision supersedes older mediated-checkout and verified-seller-bank-instruction language in this document.

- The storefront is a catalog and enquiry/order-intent surface; it does not collect or process product payments.
- Buyer pays the 7% deposit to RINOVYX and pays the remaining 93% directly to the seller. Buyer and seller agree directly on delivery, inspection and return terms. The seller remains responsible for product quality and fulfilment; RINOVYX does not mediate ordinary disagreements.
- RINOVYX records only the sale facts needed for commission calculation and audit, with clear seller-reported provenance. It does not verify or guarantee buyer-to-seller payment.
- Seller commission payments and subscription fees are the only payment classes payable to RINOVYX. They are platform revenue, not customer purchase funds.
- Do not display unverified seller bank details as platform-approved instructions. Do not create buyer receipt upload or buyer-payment verification as a V1 launch dependency.
- The existing public order endpoint's fail-closed response remains in place until its behavior is re-scoped and tested as a non-payment enquiry/order-intent path. Do not enable it merely by removing the 503.
- The seller receiving-account onboarding, buyer payment verification, buyer receipt handling, seller payout and mediated buyer/seller payment flow described in superseded sections are not V1 requirements under this decision.


## V1 direct-settlement order-intent implementation (2026-12-13)

The public `POST /api/public/storefront/orders` endpoint now records a non-payment seller-directed order intent. It requires the buyer to accept direct seller settlement and separately consent to sharing the submitted name/contact details with that seller. The server validates selected active products, quantities, stock, the seller's accepted V3 terms and a request idempotency key. The database creates a draft storefront order and immutable product/category/commission-policy snapshots. Buyer contact and shipping details remain unavailable to seller accounts until the order is confirmed or fulfilled; cancelled and draft orders never disclose these fields.

This endpoint does not itself initiate or verify payment. The buyer's 7% deposit is paid to RINOVYX through the separate manual declaration/verification path; the remaining 93% is paid directly to the seller. Seller return confirmation is a separate, order-scoped action; a platform refund is recorded only after the manual transfer has actually been made. The current rate limiter is process-local and is not suitable for multi-instance public production; a shared limiter is still a release requirement.


## Seller-reported payment evidence UI — 2026-12-19

The seller panel now exposes an explicit action for a fulfilled storefront order to record the seller's assertion that the buyer paid directly under their agreement. The action is gated by `order.payment.receipt.record`, requires an explicit confirmation, uses a stable order-scoped idempotency key, and is hidden after the immutable receipt event exists. Order reads expose only a boolean receipt-recorded indicator; they do not expose payment evidence to public users.

This is a seller attestation only. It is not independent bank verification, and the interface states that distinction. The event is append-only and must not be represented as a verified payment guarantee by RINOVYX.

Buyer purchase confirmation remains a separate optional corroboration event and is not implemented in the current direct-settlement order-intent flow: migration 079 intentionally does not issue buyer receipt/access tokens. If buyer confirmation is retained as a pilot requirement, a secure token-issuance, delivery, revocation and buyer-authorized confirmation flow must be designed and tested before implementation. Do not add an unauthenticated order-ID-only confirmation endpoint.



## Seller-social referral requirement for direct order requests — 2026-12-19

For the 10-store pilot, the public storefront remains browseable from any source, but its direct seller order form is shown only after the buyer opens the store through an active tracked `seller_social` link and the server issues a short-lived proof. The raw proof is kept in page memory only. The API rejects missing or malformed proof before encrypting or writing buyer data; PostgreSQL migration 106 further restricts proof issuance to the seller-social channel and atomically validates and consumes it in the order trigger. Missing, expired, disabled, wrong-channel, replayed or concurrently consumed proof aborts the order transaction.

The buyer-facing gate asks visitors arriving through marketplace discovery or a plain storefront address to request the seller's tracked social link. No buyer contact is disclosed for those visits through the direct order flow. The existing independent shipping-details consent and the immutable seller-owned acquisition gate for buyer contact remain in force.

Release acceptance must cover: (1) plain URL and marketplace-origin visit can browse but cannot see or submit the order form; (2) active seller-social tracked link reveals the form after proof issuance; (3) missing/malformed/expired/disabled/reused proof is denied at the API/database boundary; (4) valid proof is consumed once with the order and produces seller-owned acquisition evidence; (5) buyer contact remains unavailable for unknown provenance; (6) draft and cancelled orders disclose neither buyer contact nor shipping details; (7) confirmed/fulfilled orders expose buyer contact only with seller-owned provenance and consent; (8) shipping address disclosure still requires its separate explicit consent. CI and a real PostgreSQL migration/integration run are required; migration 101 must not be run in production as part of this code-only change.
