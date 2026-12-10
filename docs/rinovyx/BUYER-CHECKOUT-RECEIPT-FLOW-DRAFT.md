# RINOVYX Buyer Checkout and Receipt Flow
**Status:** DRAFT — NOT APPROVED  
**Parent implementation:** PR #174  
**Scope:** Buyer capability checkout, receipt evidence, independent finance review, and commission eligibility  
**Activation:** Disabled by default. This document grants no migration, deployment, provider activation, or live-finance permission.

## 1. Non-negotiable invariants
1. A buyer-facing route must never trust a client-supplied tenant ID after checkout creation. Tenant, seller, currency, products, prices, category rates, and payment destination are derived from persisted server-side records.
2. A buyer capability is scoped to exactly one checkout/order, stored as a hash, expires, is revocable, and is compared in constant time. It grants no seller-panel or tenant-wide access.
3. The checkout preview is read-only. The server recomputes availability, prices, discounts, shipping, totals, and the immutable order summary at placement. Any material change invalidates the preview and requires a new acknowledgement.
4. Checkout is unavailable unless an independently verified seller payment instruction is active and all material delivery, return, cancellation, support, currency, and price facts are configured and internally consistent.
5. The disclosure presented to the buyer is an immutable, versioned Persian text. Persist its version, SHA-256, exact rendered text or immutable reference, order-summary hash, buyer capability identity, and acknowledgement timestamp. No default-checked consent.
6. Payment instruction details are snapshotted into the checkout. Later seller bank-account changes must not silently change an existing order's beneficiary.
7. Buyer receipt submission creates evidence only. It does not confirm payment. The uploaded image is not proof of payment by itself.
8. Receipt evidence is private, immutable, quarantined, scanned, and reviewed by an independent RINOVYX finance user. Seller and buyer identities cannot approve or reject it.
9. Payment verification, fulfilment, cancellation/refund, dispute, reversal, and commission eligibility are distinct state dimensions. Commission is blocked until verified payment, eligible fulfilment, valid attribution, and all policy gates pass.
10. No OCR result, screenshot, seller assertion, webhook without authenticated reconciliation, or client-provided status can mark payment verified.

## 2. Buyer API boundary
Suggested public routes, mounted only behind the platform's public rate-limit and abuse-control boundary:
- `POST /api/rinovyx/buyer/checkouts/preview`: accepts public store identifier and product/variant/quantity choices; derives tenant and all commercial facts server-side. Returns a short-lived opaque preview token and complete buyer-visible summary. Does not create an order or reserve payment.
- `POST /api/rinovyx/buyer/checkouts`: accepts preview token, buyer contact details, and explicit acknowledgement. Revalidates all facts in one transaction; rejects stale preview, changed prices/stock/shipping/payment destination, inactive disclosure, or missing seller configuration. Creates pending order + checkout snapshot + random capability token (only token hash persisted). Return raw token once.
- `GET /api/rinovyx/buyer/checkouts/:capability`: returns only the single checkout's public status, order summary, payment instructions snapshot, and permitted buyer actions. Never exposes internal tenant IDs, seller user details, or other orders.
- `POST /api/rinovyx/buyer/checkouts/:capability/receipt`: multipart upload with strict size, MIME allow-list, signature sniffing, streaming limits, rate limits, idempotency, digest duplicate detection, and quarantine-only storage. Reject until a private storage adapter and scanner are both healthy.
- `GET /api/rinovyx/buyer/checkouts/:capability/receipt-status`: returns coarse buyer-safe receipt status and rejection reason without internal reviewer data.

Capability tokens must be high-entropy random values, stored only as cryptographic hashes, expire quickly (target 30 days, configurable), be revocable, and be excluded from logs, analytics, traces, URLs in referrers, and error messages. Prefer an Authorization header or POST body for capability use; do not put secrets in query strings.

## 3. Secure receipt pipeline
1. Stream bytes to a private quarantine adapter; never buffer unbounded request bodies in memory.
2. Enforce configured maximum bytes, allowed extensions, declared MIME, detected file signature, image dimensions/pixel limits, and decompression limits.
3. Generate opaque random object keys. Never use client filenames as storage paths.
4. Calculate SHA-256 while streaming. Detect duplicates within the applicable order/account scope without revealing cross-customer matches.
5. Persist immutable metadata as `quarantined`; no finance review is possible yet.
6. Send the private object to a malware/content scanner through an explicit adapter contract. Timeout, unavailable scanner, unknown result, or adapter error means fail closed; keep quarantined and do not expose to reviewers.
7. Only a trusted scanner identity may transition evidence to `clean` or `rejected`. The ordinary application role must not be able to forge scanner results.
8. Only clean evidence enters the finance review queue. Reviewer access uses short-lived, single-purpose, audited URLs or an authenticated streaming proxy. No public bucket or permanent object URL.
9. Preserve evidence digest, scan engine/version/result, timestamps, reviewer decision, reason, and append-only event history. Retention and deletion rules require privacy/legal approval.

Storage and scanner providers remain unselected. No Cloudflare, S3, or other provider is assumed.

## 4. Independent finance review
Finance queue filters only records with clean scan state and pending review. Finance actions require the existing platform-finance permission boundary, fresh MFA step-up, reason capture, audit events, and database-enforced separation from buyer and seller identities. A reviewer who is or was associated with the seller tenant must be rejected according to the approved conflict policy. The reviewer must compare amount, currency, beneficiary, transaction reference, date/time, and reliable bank-side evidence where available. If evidence is insufficient, retain `under_review` or move to `disputed`; never infer success.

## 5. State model
- Checkout: `created`, `awaiting_payment`, `receipt_submitted`, `under_finance_review`, `payment_verified`, `payment_rejected`, `disputed`, `reversed`, `cancelled`, `expired`.
- Receipt upload: `quarantined`, `scanning`, `clean`, `rejected`, `scan_error`.
- Finance review: `pending`, `under_review`, `verified`, `rejected`, `disputed`, `reversed`.
- Fulfilment: independent order lifecycle; payment verification must not automatically mark an order fulfilled.
- Commission: `blocked` until payment is verified, fulfilment qualifies, attribution is valid, and immutable rate/version rules pass. A later reversal must create a compensating ledger event, never rewrite posted history.

Transitions must be explicit, monotonic where appropriate, idempotent, concurrency-safe, and enforced in database functions/triggers as well as API validation.

## 6. Required tests before enabling
- Cross-tenant and cross-order capability isolation; expired/revoked token; token never stored/logged in plaintext.
- Price, stock, shipping, currency, disclosure, bank destination, and order-summary tampering between preview and placement.
- Missing/inactive disclosure, missing seller terms, unverified bank destination, and inconsistent totals fail closed.
- Oversized, spoofed MIME, malformed, polyglot, decompression-bomb, duplicate, and malware-positive uploads.
- Storage/scanner outage, timeout, unknown verdict, retry, duplicate idempotency key, and partial upload cleanup.
- Seller/buyer self-review, suspended/former tenant membership conflict, missing MFA, unauthorized role, and audit failure.
- Concurrent receipt submissions and concurrent finance decisions.
- Verified payment without fulfilment does not release commission; refunds/reversals create compensating ledger events.
- Full API + PostgreSQL integration + security regression tests and CI on the exact PR head.

## 7. Current implementation boundary
PR #174 currently contains seller payment-instruction registration/review and database foundations for buyer checkout/evidence. It does not yet implement the public buyer API, private object storage, scanner, receipt-review queue, or commission/fulfilment integration. Keep the PR Draft and all buyer payment/disclosure activation disabled until those components and tests are complete.

## 8. Schema and implementation gap audit (2026-12-09)

Read-only inspection of the current product, customer, order, and checkout migrations identified blockers that must be resolved before implementing buyer preview/place:

1. **No public store identity is defined.** The current store identity is the internal `tenants.id`. There is no verified public slug/handle or published-store state in the inspected store schema. Buyer preview must not accept a tenant ID as its store selector. Add a unique, normalized, reserved-word-safe public store handle and explicit storefront publication/disable state, with a controlled seller/platform lifecycle.
2. **Product availability is not represented sufficiently for checkout.** The current product row provides name, SKU, category, price and archive state. It does not provide stock quantity, purchasability, variant selection, or a verified availability rule. Do not promise stock or accept a buyer order until an explicit availability model is approved and enforced transactionally.
3. **Shipping and discount totals are absent from the order model.** The current order schema requires `total_minor_units = subtotal_minor_units`; order items snapshot gross unit price and line amount. Founder policy sets the buyer-facing shipping charge to zero in V0.1: no shipping fee may be added to the buyer's payable total, and seller logistics costs are not passed through to the buyer. The financial snapshot must record this zero explicitly with the applicable policy source/version; never default an unknown shipping amount to zero. Discount, tax and other fee values still require explicit evidence and immutable snapshots; unknown values must not be assumed. Add the required order-level financial snapshots and an explicit pricing formula before enabling checkout.
4. **The current order API is seller-authenticated and tenant-selected.** It requires an authenticated principal, a `tenantId` query selector, and tenant authorization. It is not a public buyer API and must not be reused as one. A public checkout service must resolve the store handle to tenant server-side, validate public storefront state, and create customer/order/order-items/checkout atomically through a narrowly scoped database function or equivalent audited service boundary.
5. **The checkout table depends on an order already existing.** Migration 046 adds a restrictive foreign key from checkout to order. It does not itself create orders, customers, stock reservations, or public store resolution. Buyer placement must create all related records in one transaction and bind the buyer capability to the exact resulting order.
6. **Commission and payment gates must remain separate.** Order confirmation or receipt submission cannot release commission. The approved basis is net merchandise actually collected after discounts; separately identified tax, shipping and other charges are excluded. The current category-specific discount-allocation rule is not implemented, so a non-zero discount must fail closed until an auditable item/category allocation is approved and verified. Pin the accepted per-store agreement and category-policy version, require independent finance verification and eligible fulfilment, and use compensating ledger entries for reversals.
7. **No seller terms should be inferred.** Checkout remains unavailable until seller delivery, dispatch, cancellation, return/refund, support and contact terms are explicitly captured, versioned, and validated. Missing material data blocks placement.

**Implementation decision:** do not add a buyer preview/place endpoint against the present schema. First design and review the public store identity, purchasability/stock, and full order-pricing snapshots. This prevents a superficially working checkout from accepting unfulfillable orders, inventing unknown financial values, or miscalculating commission.

This audit is design guidance only. It does not approve migration execution, disclosure activation, live payment, or deployment.
