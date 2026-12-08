# RINOVYX — Buyer Checkout Domain Foundation

**Status:** DRAFT — NOT APPROVED  
**Date:** 2026-12-09  
**Scope:** Public storefront identity, product purchasability, order price snapshots, shipping, buyer checkout, payment evidence and commission eligibility.

This document defines the domain foundation required before public buyer checkout can be safely implemented. It is a design artifact only. It does not authorize migration execution, disclosure activation, live payment, deployment, or production use.

## 1. Current-schema findings

Read-only inspection of migrations 023, 026, 044, 045, 046 and 047 and the current seller order/store routers established:

- `tenants.id` is an internal tenant identifier. No public store handle or storefront publication state is defined.
- `products` contains name, SKU, category, price and archive state. No stock quantity, purchasability state, variant or reservation model is defined.
- Existing `orders.total_minor_units` is constrained to equal `subtotal_minor_units`. There is no shipping, seller-funded discount, tax, or fee snapshot.
- Existing seller order routes require an authenticated principal and a tenant selector. They are not buyer checkout endpoints.
- Migration 046 requires a pre-existing order and payment-instruction version. It does not create the order or customer.
- Migration 047 provides status lookup only. No checkout creation or buyer token issuance path exists.
- Buyer receipt upload remains deliberately unavailable until private quarantine storage and scanning exist.

Therefore public preview/place must not be implemented by reusing the seller order API or accepting a client-supplied tenant ID.

## 2. Public store identity

Add a dedicated public storefront identity, separate from the internal tenant ID:

- `public_store_slug`: lowercase ASCII slug, 3–40 characters, unique case-insensitively, normalized at write time.
- Allowed form: `[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])?`; no consecutive separators; reserve platform/system words and route names.
- Slug is not an authentication secret and must not expose internal tenant identifiers.
- `storefront_status`: `unpublished | published | suspended | closed`.
- Buyer preview resolves slug server-side to one tenant and requires `published`.
- Suspended, closed, unpublished, unknown and reserved slugs return a non-enumerating public not-found response.
- Seller can request publication only after required profile, payment instruction, policies and fulfilment facts are complete. Platform moderation may suspend publication. Every status change is audited.
- Slug changes must preserve old-slug tombstones/redirect policy and must never silently reassign a former slug to another tenant.

## 3. Product purchasability and stock

Keep the existing free-plan 20-active-product capacity rule separate from stock.

Each product needs explicit:
- `is_published` or equivalent public visibility state;
- `purchasability_status`: `available | unavailable`;
- inventory mode: `untracked | tracked`;
- for tracked inventory, non-negative `available_quantity` and a reservation mechanism;
- an explicit out-of-stock policy (block checkout; no overselling in V0.1);
- product price and currency remain server-authoritative and are snapshotted into order items.

V0.1 default should be **untracked inventory only if the seller explicitly selects it** and accepts responsibility for stock accuracy. Tracked inventory must reserve quantities atomically at placement, expire abandoned reservations, and release on failed/expired checkout. No buyer-supplied price, category, tenant, currency or availability is trusted.

Product updates after checkout must not mutate the immutable order snapshot.

## 4. Pricing model and immutable quote

All amounts are integer minor units. The checkout preview is a server-generated quote with a short expiry and unique quote ID.

Required snapshot fields:
- currency code and minor-unit exponent;
- each product ID, product name/SKU/category snapshot, quantity, unit price and gross line amount;
- seller-funded discount amount and allocation per item;
- merchandise subtotal before discount;
- discount total;
- shipping method, shipping amount and delivery estimate/statement;
- tax/fee components only where legally applicable and explicitly configured;
- final buyer payable total;
- quote creation/expiry and pricing-policy version.

Formula:
`buyer_total = gross_merchandise - seller_discount + shipping + explicitly_configured_fees_and_tax`.

The system must not silently assume shipping is zero. If shipping cannot be quoted, seller must explicitly configure a supported pickup/no-shipping option and buyer must select it. Otherwise checkout is blocked.

The commission basis remains the Founder-approved **gross merchandise amount before seller-funded discount, excluding shipping**. Commission rate/category policy version is pinned per item/order. Shipping, taxes and platform fees are not included in the commission base unless a separately approved policy says otherwise.

Any change to price, quantity, stock, shipping, discount, payment destination, delivery promise or material policy invalidates the quote and requires a new preview and buyer acknowledgement.

## 5. Buyer preview and placement boundary

Suggested public routes:
- `GET /stores/:publicSlug/products/:productId` — public published product view.
- `POST /buyer/checkout/preview` — server-authoritative quote.
- `POST /buyer/checkout/place` — place only against a still-valid quote and explicit acknowledgement.
- `GET /buyer/checkouts/status` — existing capability-scoped status route.

Placement requirements:
1. Resolve published store by public slug, never by client tenant ID.
2. Re-read and lock relevant product, price, stock, seller terms and verified payment instruction inside one database transaction.
3. Validate quote expiry and exact quote snapshot; reject stale quote with a new-preview-required response.
4. Require explicit acknowledgement of the exact disclosure and order-summary hashes.
5. Create customer/order/items/checkout/payment snapshot atomically; no partial order on failure.
6. Generate a cryptographically random, high-entropy buyer capability; persist only its SHA-256 hash. Return raw token once, never log it, and scope it to one checkout.
7. Persist attribution source and commission policy version as immutable order snapshots; client attribution claims are not trusted.
8. Return a non-sensitive order reference and capability. Never return internal tenant IDs.
9. Apply idempotency key to placement to prevent duplicate orders on retries.
10. Do not send payment instruction until the seller's destination is independently verified and current.

## 6. Payment and commission lifecycle

Receipt submission is a claim and evidence attachment, not proof of payment.

Payment states:
`awaiting_payment → receipt_submitted → under_finance_review → verified | rejected`, with controlled `disputed` and `reversed` paths.

- A receipt is tied to one checkout/order and immutable after submission.
- The finance reviewer independently compares amount, currency, beneficiary, IBAN, transaction reference and bank-side evidence where available.
- Seller, buyer, and any user belonging to the seller tenant cannot approve the payment.
- A verified payment is not the same as fulfilled order.
- Commission eligibility requires, at minimum: verified payment, eligible completed fulfilment, valid attributable order, and immutable applicable commission policy.
- Refund/reversal must use compensating finance/ledger events. Posted ledger history is never edited or deleted.

## 7. Private receipt storage and free malware scanning

Initial scanner recommendation: **self-hosted ClamAV / clamd**, software-only and open source. No paid external scanning API is required for the first deployment. It is not a ChatGPT connector; it runs as a private service alongside the application infrastructure.

Required processing pipeline:
1. Authenticate buyer capability and enforce per-checkout rate/size limits.
2. Stream upload directly to a private quarantine object store; do not buffer arbitrary uploads in application memory.
3. Validate file signature/content independently of filename and claimed MIME. V0.1 allowlist should be limited to JPEG, PNG and PDF, with a 10 MiB hard ceiling.
4. Calculate SHA-256 while streaming; detect duplicate evidence without exposing another buyer's receipt.
5. Scan the quarantined object through ClamAV `clamd` using the INSTREAM protocol, with strict connection/read/write timeouts and configured maximum stream size.
6. Only an explicit clean response transitions `upload_state` to `clean`. A malware match becomes `rejected`. Timeout, scanner outage, malformed response, unsupported file or storage error stays quarantined and cannot enter finance review.
7. Store scanner engine/signature version, scan timestamp, result and correlation ID in immutable evidence metadata/audit history.
8. Finance reviewers receive only short-lived, authorized access to clean evidence. No public object URLs, public buckets, raw IBAN/receipt content in logs, or long-lived download links.
9. Define retention/deletion schedule and legal basis before production.

Storage abstraction must support private put-to-quarantine, read-stream for scanning, private reviewer read, lifecycle retention and deletion under an audited retention process. A local filesystem is not an acceptable production default for horizontally scaled managed hosting unless durable private volume, backup, encryption, access controls and single-writer semantics are explicitly proven.

**Fail-closed rule:** no configured storage adapter or no healthy scanner means receipt upload is unavailable. Do not mark a receipt clean by application input, OCR, file extension, or manual override.

## 8. Required test gates

- Slug normalization, uniqueness, reserved words, non-enumeration and suspended/unpublished access.
- Buyer cannot choose tenant, product price, category, currency, shipping fee, discount or payment destination.
- Concurrent stock reservation cannot oversell.
- Quote expiry and every material-change invalidation path.
- Atomic order/customer/checkout creation and idempotent retries.
- Disclosure and order-summary hashes match exactly; unchecked acknowledgement blocks placement.
- Buyer capability is high entropy, one-checkout scoped, expiring/revocable, never accepted in URL/query, and never logged.
- Upload MIME spoofing, oversized stream, malformed PDF/image, duplicate digest, scanner FOUND, scanner ERROR, timeout, disconnected scanner and storage outage.
- Scanner error never moves evidence to clean/finance review.
- Finance separation-of-duties, MFA, append-only audit and tenant-member exclusion.
- Payment verified but not fulfilled does not release commission.
- Reversal/refund uses compensating ledger entries and cannot rewrite posted history.

## 9. Release blockers

Public buyer checkout remains blocked until:
- this domain design is reviewed and Founder-approved;
- migrations and transactional placement boundary are implemented and tested;
- seller fulfilment/return terms are complete and versioned;
- private storage and ClamAV adapter are deployed and health-checked in the selected managed host;
- independent finance receipt queue and review workflow are implemented;
- payment, fulfilment, attribution and commission gates are reconciled;
- security, privacy, legal, load and recovery tests pass;
- production activation receives separate explicit Founder authorization.

No production migration, external provider activation, live financial operation, merge or deployment is authorized by this draft.
