# RINOVYX V1 — Integrated Execution Tracker

- Repository: `hamidyaghobi70-beep/infinyx`
- Execution branch: `feat/rinovyx-v1-complete-pilot-20261212`
- Governing authorization: GitHub Issue #213
- Product baseline: PR #201 (ten-store pilot); related contracts include PR #202 and PR #209.
- Status: active engineering tracker; not a release approval.

This tracker consolidates the eight workstreams into one acceptance path. Statuses below are based on repository artifacts and CI evidence inspected on 2026-12-13. A feature is not considered complete merely because a router, migration, or design document exists.

## 1. Product contract and branch reconciliation — PARTIAL

Verified:
- PR #212 is based on `integration/rinovyx-v1-pilot-product-and-agent-20261212`.
- PR #201 defines the ten-store pilot and mandatory V1 acceptance scope.
- PR #202 defines mediated commerce, direct buyer-to-seller transfer outside platform custody, independent payment verification, and explicit fail-closed behavior.
- PR #209 contains commission-policy alignment work.

Remaining acceptance:
- Reconcile the final PR dependency graph and ensure the integration branch contains the intended versions of #201, #202, and #209.
- Resolve conflicting older policy statements against the latest Founder-approved contract before changing runtime policy.
- Verify migration ordering and a clean upgrade from the supported historical baseline.

## 2. Seller registration, workspace, store and product panel — PARTIAL

Verified:
- Authenticated tenant/store APIs and product management routes exist.
- Product capacity helper and category validation exist in the repository.
- Seller invite/referral foundations and mobile-oriented panel changes are present in PR #212.

Remaining acceptance:
- Complete browser-level first-run onboarding from invitation or sign-up through workspace creation and store publication.
- Verify tenant ownership, authorization, validation errors, and attribution end to end.
- Capacity implementation is explicit: ordinary Free stores receive 3 active products; only tenant IDs supplied through the trusted server-side `RINOVYX_PILOT_STORE_IDS` allowlist receive the ten-store pilot allowance of 20. The allowlist rejects malformed, duplicate or more-than-10 entries and is never read from a request. Tests cover the default, 20-product pilot grant and fail-closed parsing. Remaining acceptance: verify the actual private-pilot environment config and exercise 3/4 and 20/21 boundaries through the authenticated product API.
- Confirm the final approved brand assets are used; do not substitute a guessed logo.

## 3. Private media and buyer receipt evidence — BLOCKED / NOT COMPLETE

Verified:
- PR #212 explicitly lists provider-backed durable private storage and secure upload flows as outstanding.
- A provider-neutral S3-compatible SigV4 signer now exists in `src/storage/private-object-storage.ts`, with short-lived PUT/GET URLs, HTTPS endpoint checks, constrained opaque object-key segments, and deterministic signature tests. CI run `49034736608` for commit `fe37868141df656ded3e8679864fc873281d17a2` completed successfully (run #6130).
- This signer is not yet connected to an authenticated upload/download API, tenant/order authorization, object metadata persistence, or buyer receipt-evidence lifecycle. Therefore private receipt storage remains BLOCKED / NOT COMPLETE.
- PR #212 explicitly lists the buyer receipt-evidence lifecycle as outstanding.
- Migration 072 adds private buyer receipt-evidence metadata and event history, forced tenant RLS, no direct runtime table privileges, and a narrow token-bound SECURITY DEFINER recording function. The function accepts only unexpired buyer tokens for confirmed/fulfilled storefront orders and validates opaque order-bound object keys, allowed content types, a 5 MiB ceiling and SHA-256 metadata.
- Migration 072 is a database boundary only: it does not upload bytes, verify that an object exists in storage, expose buyer retrieval, or implement evidence review. The API must call the recording function only after a private-storage upload has been independently checked; until that flow exists, receipt evidence remains BLOCKED / NOT COMPLETE.
- A receipt or seller assertion must not be treated as independent payment verification.

Remaining acceptance:
- Implement private object storage behind an application-owned storage interface, with size/type validation, authorization, opaque identifiers, no public raw paths, and audit events.
- Add buyer-authorized receipt submission, retrieval and status history with strict tenant/order binding.
- Keep evidence in submitted/unverified state unless an approved authoritative verification source actually confirms payment.
- Test unauthorized access, cross-tenant access, invalid content, oversized files, duplicate submission and storage failure.

## 4. Mediated order lifecycle, privacy, stock and fulfilment — PARTIAL; PUBLIC CHECKOUT MUST STAY CLOSED

Verified:
- Public storefront order submission currently returns `503 mediated_checkout_not_ready` and does not write to PostgreSQL.
- Migrations 064–070 add stock reservation, buyer status access, private buyer-contact separation, legacy-note scrubbing, public availability filtering and restricted SQL function grants.
- Migration 071 replaces the public order SQL function with a forward-only definition that revalidates explicit product availability and tracked stock quantity inside the transaction; its runtime grant remains restricted to `infinyx_app`.
- The PostgreSQL security integration test now inspects the installed order function definition and asserts the active-status and sufficient-stock predicates.
- Inventory and fulfilment APIs and tests exist.
- The mediated-checkout security gate documents the missing requirements.

Remaining acceptance:
- Implement buyer-private order submission without placing buyer PII in seller-visible customer/order projections.
- Bind seller account/version, order amount/currency snapshot and terms-consent evidence to accepted orders according to the approved contract.
- Implement idempotency, atomic order/stock behavior, secure buyer status-token issuance and revocation, and privacy-minimized status responses.
- Complete buyer/seller mediated lifecycle, cancellation, return, complaint and audit history.
- Prove concurrency, rollback, retry and cross-tenant protections with database-backed tests.
- Do not remove the 503 gate until every release-blocking test passes in private staging.

## 5. Policies, consent, privacy and support — PARTIAL

Verified:
- Storefront analytics consent UI and consent-gated pseudonymous landing events exist.
- A dispute/adjustment foundation exists.
- The mediated-checkout security gate requires versioned buyer terms and atomic consent evidence.

Remaining acceptance:
- Present complete, versioned buyer and seller terms at the correct decision points and persist consent version, timestamp and correlation evidence.
- Support consent withdrawal for analytics and verify no subsequent tracking occurs.
- Complete buyer and seller support/issue intake, case references, authorized views, state transitions and append-only history.
- Verify that no logs, exports, notifications or seller projections disclose buyer-private contact data.

## 6. Commission and finance simulation — PARTIAL

Verified:
- Commission policy, terms, statements and seller payment-review foundations exist in the repository.
- PR #201 and PR #209 contain policy and reconciliation material.

Remaining acceptance:
- Reconcile all runtime rates and calculation bases with the latest authoritative Founder-approved policy before treating any rate as final.
- Test gross-before-store-discount basis, category mapping, currency precision, immutable order snapshots, statement calculation and dispute adjustments.
- Complete 24-hour policy state transitions only where supported by the approved contract and tests.
- Keep all settlement paths simulated; no transfer, bank credential collection or real-money state change.

## 7. Smart Marketing Agent — PARTIAL

Verified:
- Local growth, marketing-agent and sales-assistant foundations exist.
- The V1 scope requires deterministic, zero-external-AI draft generation and prohibits automatic publishing, outbound messages and paid AI API usage.

Remaining acceptance:
- Connect the single Smart Marketing Agent to verified store/product data and the seller panel.
- Produce copy-ready drafts and shareable links/QR without inventing product claims, prices, stock, discounts or guarantees.
- Verify tenant isolation, usage/cost governance and safe failure behavior.
- Keep publishing and outbound messaging disabled.

## 8. Integrated acceptance, security, recovery and private-pilot readiness — PARTIAL

Verified:
- CI run `49029893287` for head `3f8dac8516a28df2e8d27e3b1db5ec83382ff1db` completed successfully: all 10 jobs passed, including Node 22/24 platform matrix, PostgreSQL RLS, historical migration upgrade, dependency audit and Keycloak/PostgreSQL BFF interoperability.
- Latest focused CI run `49034736608` for commit `fe37868141df656ded3e8679864fc873281d17a2` also completed successfully (run #6130). This verifies the signer and its tests within the current branch; it does not close the end-to-end receipt upload or checkout gates.
- Full CI run `49038686370` (run #6195) completed successfully for exact head `3caf4495ddef505b6f499e43f62d8fadec81f6ab`: all 10 jobs passed, including Node 22/24 across Ubuntu/macOS/Windows, PostgreSQL RLS, historical migration upgrade, dependency audit and Keycloak/PostgreSQL BFF interoperability. Subsequent migration 072, its integration assertions and the updated 69-migration upgrade check were committed after this run and require a fresh CI result.
- The current head also hardens Smart Marketing Agent context selection so drafts are generated only for active, non-archived products with positive tracked stock (or untracked stock). The API tests assert both SQL predicates.
- iPhone/iPad PWA-style installation is now implemented for the authenticated private demo: iOS standalone metadata, a localized Safari “Add to Home Screen” helper (including iPadOS desktop-mode detection), a scoped service worker that caches only the manifest/icon shell, and authenticated asset routes. `test/api/app.test.ts` covers the private route/session, manifest, icon, service-worker scope and the iOS installation instructions. The latest full CI result on the preceding iOS implementation commit passed all 10 jobs; subsequent line-break and regression-test changes are awaiting their own CI run.
- iOS remains PWA-style, not a native App Store app. The dedicated 180×180 PNG Apple touch icon is implemented and covered by authenticated-route/PNG-signature tests. Physical iPhone/iPad verification of installation, launch, layout, icon rendering and session expiry remains a pilot acceptance item; desktop CI does not prove device-level iOS compatibility.
- A green CI run proves the tested commit only; it does not close the outstanding V1 journeys.
- PR #212 has no unresolved inline review threads at the time of inspection.

Remaining acceptance:
- Add and pass the complete synthetic journey: seller onboarding → store/product publication → consented storefront visit → mediated order → receipt evidence → buyer status tracking → fulfilment/support → commission calculation → simulated settlement.
- Add mobile browser end-to-end coverage and verify responsive seller/buyer journeys.
- Perform non-production backup and restore verification with documented recovery evidence.
- Verify security controls, rate limits, trusted proxy assumptions, storage failure behavior, audit redaction and cross-tenant isolation.
- Review the Cloudflare bot's reported failed, not-deployed build for commit `3f8dac8` as a configuration anomaly; do not infer that a production deployment occurred from that bot comment.

## Latest execution update — 2026-12-13

- Added migration 072 for the private buyer receipt-evidence metadata boundary. It is intentionally not described as an upload feature: provider upload, post-upload object verification, buyer-facing retrieval and review-state workflow remain unimplemented.
- Added PostgreSQL integration assertions for forced RLS, runtime-role table denial, function ACLs, token expiry/order-state binding and metadata validation.
- Updated historical migration-upgrade CI from 68 to 69 current migrations. The new CI run must pass before this work is accepted.
- Current policy remains unchanged: public checkout returns 503; no merge, deployment, production migration, real payment or outbound marketing.

## Global execution and release constraints

- Use synthetic data and free/local resources during implementation.
- Preserve private-by-default behavior and fail-closed security boundaries.
- Do not merge, release, deploy, migrate a production database, activate public checkout, send outbound marketing, incur paid infrastructure costs, or perform real financial operations under the standing engineering authorization.
- The V1 implementation is ready for end-stage Founder review only after all eight workstreams meet their acceptance requirements and the evidence is attached to the development PR.
