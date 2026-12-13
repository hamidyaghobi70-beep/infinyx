# RINOVYX V1 — Seller Panel 13-Item Implementation Audit

Audit baseline: branch `feat/rinovyx-v1-complete-pilot-20261212`, based on the merged Growth Engine V1 work. This is a source inspection, not a production-readiness certification.

| # | Required seller-panel capability | Source evidence | Current finding | V1 completion requirement |
|---:|---|---|---|---|
| 1 | Seller registration/account | `src/api/tenant-router.ts`, `src/api/rinovyx-workspace-router.ts`, identity/session migrations | Authenticated tenant creation creates the owner membership. Seller invite code now survives the invite landing → login → first-store creation path and is recorded atomically with onboarding. Full browser/OIDC journey still needs end-to-end verification. | Complete and test signup/login → create seller workspace → owner membership → recovery/session lifecycle and invite attribution. |
| 2 | Business profile/contact settings | `src/api/rinovyx-store-router.ts`, migration 023 | Read/update API exists for name, description, public email/phone, website, timezone and currency. | Complete seller UI, validation, onboarding and privacy-safe field visibility. |
| 3 | Store name and unique public address | migrations 051–053; storefront host resolver; release storefront contract | Slug, publication lifecycle and public host lookup exist in source. Hosting/DNS is explicitly not configured by source code. | Complete panel flow and tests; verify deployment configuration later under separate release approval. |
| 4 | Store logo and cover image | No dedicated store-image upload route/schema identified in the inspected seller API and migration set. | Missing/unverified. | Secure image upload, validation, storage policy, ownership checks, safe public rendering and tests. |
| 5 | Product create/edit/list/archive and images | `src/api/rinovyx-store-router.ts`, migration 023 | Product metadata CRUD/category/price exists. No complete product-image upload path identified. | Complete panel UX, safe image handling and active-product limits. |
| 6 | Price and product details | `src/api/rinovyx-store-router.ts`, migration 023 | Price/currency/category/name/description/SKU exist in source. | Verify UI, currency display, required-field rules and tests. |
| 7 | Inventory management | Migrations 061 and 064; `src/api/rinovyx-inventory-router.ts`; `src/api/rinovyx-store-router.ts`; `src/api/rinovyx-order-router.ts`; `public/index.html` | Seller can set/read quantity and availability. Confirming a seller-entered order locks products, validates stock, atomically decrements tracked quantities and records a reservation; cancellation releases and restores it. RLS integration tests cover reservation, release and insufficient stock. | Integrate the same atomic reservation lifecycle into mediated public checkout and add concurrent-checkout race tests before enabling customer checkout. |
| 8 | Product categories | `src/api/rinovyx-store-router.ts` | Approved category codes are validated in API. | Ensure seller UI exposes all approved categories and maps rates correctly. |
| 9 | Seller order list/detail/management | `src/api/rinovyx-order-router.ts`, migration 026 | Authenticated seller order API exists. | Complete order panel UX and buyer-safe serialization; reconcile public orders and seller permissions. |
| 10 | Preparation/dispatch/completion statuses | Migrations 062 and 065; `src/api/rinovyx-fulfillment-router.ts`; `src/api/rinovyx-order-router.ts`; `src/api/rinovyx-public-storefront-router.ts`; `public/index.html` | Seller panel advances confirmed orders through preparing → dispatched → completed with append-only history. A buyer bearer-token API and security-definer database function now expose a privacy-minimized order status and item snapshot without contact details. Public checkout remains disabled, so token issuance and the full buyer journey are not yet live. | Integrate status token issuance with secure mediated checkout and verify buyer access, expiry, cancellation and fulfilment states in database-backed end-to-end tests. |
| 11 | Store visit and channel statistics | `src/api/rinovyx-growth-router.ts`, migrations 058–059 | Consent-based landing views and channel aggregation exist. | Complete seller panel presentation, consent withdrawal UX and end-to-end analytics tests. |
| 12 | Store/product/referral links and QR | `src/api/rinovyx-growth-router.ts`, `src/core/rinovyx-growth-engine.ts`, migration 063, `src/api/tenant-router.ts`, `public/seller-invite.html`, `public/index.html` | Seller-owned links and QR exist. Seller invite code now persists for seven days through login and is attributed only after successful tenant creation; referrer sees aggregate successful signups, not invitee identity. No referral reward/payout is created. | Verify each link kind/target and run the complete invite → login → tenant creation → aggregate report journey in CI/browser tests. |
| 13 | Smart Marketing Agent | `src/core/rinovyx-marketing-agent.ts`, agent API and tests | Local deterministic copy generation exists without external AI API spend. | Complete panel UX, use only verified product/store data, retain draft-only/no-auto-publish policy and test. |

## Critical blocker discovered

The public storefront currently renders an explicit “checkout coming soon” message. Its public order endpoint deliberately returns `503 mediated_checkout_not_ready`; this is asserted by `test/api/rinovyx-public-storefront-router.test.ts`. Therefore public customer ordering is not implemented, even though seller-entered order APIs and order/financial foundations exist.

## Referral code and channel clarification

The Growth Engine supports `seller_invite` links and `seller_referral` as a channel. That proves a link/channel foundation exists; it does not by itself prove that a referred seller can complete signup, that referral attribution is persisted through onboarding, or that the seller panel reports those outcomes. V1 requires the invite → signup → attribution path and its tests. Referral rewards/payouts remain excluded from V1.



## Implementation batch 1 — committed on the feature branch

- Migration 061 adds optional stock quantity, availability state, and append-only inventory history.
- Seller inventory GET/PATCH endpoints enforce authentication, tenant authorization, product-row locking, input validation and security audit.
- Product creation and listing now include inventory fields; the seller panel can create and edit inventory.
- The product form and category editor expose the full approved category set rather than the former four-category subset.
- Migration 062 adds a separate fulfilment lifecycle and append-only event history; the seller panel uses the new progression and cannot use the legacy fulfil endpoint to bypass completion.
- Existing fulfilled orders are backfilled as completed for the new fulfilment state.
- Migration 063 adds append-only seller referral conversion attribution with globally unique seller-invite codes and no reward/payout logic.
- Seller invite code is stored in a short-lived first-party cookie, passed through login, and recorded in the same transaction that creates the referred seller's first workspace.
- The seller panel now reports aggregate successful seller signups by invite code without exposing invitee identity.
- API validation tests were added for inventory, fulfilment, referral authorization and referral onboarding. These tests have not yet been confirmed passing; CI is running on draft PR #212.

The remaining critical work is still substantial: secure object storage and image upload, atomic inventory reservation/release in checkout, buyer-private order/contact records, mediated public checkout and buyer status access, and the complete browser/database end-to-end journey.

## Verification limits

This audit was performed by source inspection through the repository connector. No local checkout/build/test execution was available in this execution path. No test is claimed to have passed here. CI must be run on the implementation PR; database integration tests require an isolated test database. No production migration, deployment, release, DNS, payment, or outbound marketing action is authorized by this work.

## Required completion gates

- All 13 rows implemented in seller/customer experiences where relevant.
- Automated tests for happy paths, validation, authentication, tenant isolation, privacy, invalid transitions, idempotency and concurrency.
- Full journey: seller signup → profile/store setup → image/product/category/stock → publish → referral link/QR → attributed seller signup → agent draft → consented analytics → public customer order → receipt evidence → fulfilment tracking → commission and simulated settlement.
- The UI must not claim payment confirmation or settlement without trusted evidence.
- CI green; unresolved external integration checks are documented rather than bypassed.


## Implementation batch 2 — stock reservation foundation

- Migration 064 adds tenant-scoped order reservation rows and extends append-only inventory event reasons for order reservation/release.
- Seller order confirmation now locks product rows in stable order, rejects inactive/unavailable/insufficient-stock products, decrements tracked stock atomically, records immutable inventory evidence and creates reservation records.
- Cancelling a confirmed order releases outstanding reservations and restores stock within the same tenant transaction. A failed restore aborts the cancellation transaction rather than silently losing inventory.
- PostgreSQL RLS integration coverage verifies successful reservation, release on cancellation and rejection of insufficient stock without partial mutation.
- CI run `49024224425` passed all jobs, including 60/60 PostgreSQL RLS tests and historical migration upgrade 36 → 61. This does not certify public checkout, upload storage or production readiness.


## Implementation batch 3 — buyer status privacy boundary

- Migration 065 adds a security-definer lookup for a valid buyer bearer token, returning only order status, fulfilment status, buyer receipt confirmation timestamp, currency/totals and product-line snapshots. It does not return customer identity, email, phone, seller private notes or payment-verification claims.
- The public API accepts only a 64-character bearer token, hashes it before database lookup, disables caching/referrer leakage and fails closed for invalid/expired tokens.
- API tests cover token validation, hashed-token handling and the response privacy allowlist. Public checkout remains disabled; the token is not issued until the buyer-private checkout and evidence flow are complete.
- CI run `49024624341` passed all jobs, including 60/60 PostgreSQL RLS tests and historical migration upgrade 36 → 62.


## Implementation batch 4 — prevent buyer-source downgrade bypass

- A follow-up review found that the original privacy trigger redacted contact fields while a record remained `source='website'`, but did not prevent a seller-side update from changing the source to `manual` in the same statement. That could allow subsequent edits to repopulate seller-visible contact fields.
- Migration 067 makes website origin immutable for website-originated buyer records and retains redaction on every update.
- The PostgreSQL integration test now attempts to restore PII while changing the source to `manual`; it asserts both the source and private placeholder remain unchanged.
- This closes the identified downgrade path; it does not implement public checkout or buyer receipt uploads.


## Implementation batch 5 — protect buyer order notes

- Review of the existing public-order database function found that buyer-provided notes were copied both into the private buyer-contact record and into `orders.notes`, which is exposed by seller order APIs.
- Migration 068 installs a database trigger that nulls notes for storefront-origin orders on insert and update, and prevents changing a storefront order's origin to bypass the rule.
- Added a PostgreSQL integration assertion that verifies the trigger and its immutable-origin/redaction logic.
- Public checkout remains disabled. This change protects seller-visible order records but does not implement checkout activation or receipt-file uploads.


## Implementation batch 6 — scrub historical storefront notes

- Migration 069 removes previously stored `orders.notes` values from all storefront-origin orders after the write-time guard in migration 068 is installed.
- This is forward-only because buyer notes may contain personal data; the removed values are not restored by rollback.
- CI migration-count guard updated to include migration 069.


## Implementation batch 7 — public product availability boundary

- Review of the public storefront SQL read function found that it selected all non-archived products, including products marked inactive or out of stock after migration 061.
- Migration 070 changes public storefront reads to expose only `availability_status='active'` products with either untracked stock (`NULL`) or positive tracked quantity.
- Public execution of the storefront read and legacy public order-submission SQL functions is revoked; only the backend runtime role `infinyx_app` can execute them. The public HTTP route remains responsible for its own safe mediation and checkout is still disabled.
- Added PostgreSQL integration assertions for the SQL filter and function privileges; CI migration count updated to 67.
