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
- Seller order records expose `orderOrigin=storefront` so public requests are distinguishable from orders manually entered in the seller panel.
- Commission assessment for storefront orders uses the category rate frozen on each order item and reconciles each item against OFG-02 financial allocations and payment receipt evidence.

## Public order rules shown to buyers

The storefront identifies the submission as a request, not an accepted order or payment. Buyers are told to confirm the final price, shipping cost and timing, cancellation/return terms, warranty, and complaint handling directly with the seller before paying. RINOVYX does not receive buyer funds. The seller remains responsible for product claims, final pricing, payment collection, fulfillment, returns, refunds, and after-sales service.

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
