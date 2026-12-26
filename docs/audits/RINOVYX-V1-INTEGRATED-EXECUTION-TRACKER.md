> **ARCHIVED / SUPERSEDED FOR THE CURRENT V1 MODEL (2026-12-20).** This tracker records the earlier 2026-12-13 implementation baseline and direct buyer-to-seller settlement model. It is retained as historical engineering evidence only; do not use its old settlement, subscription, commission, assistant-scope or release assumptions as current requirements. The operative V1 model is in [the founder-approved current-model contract](../product/RINOVYX-V1-FOUNDER-APPROVED-CURRENT-MODEL-2026-12-20.md) and [the canonical decision register / engineering audit](RINOVYX-V1-CANONICAL-DECISION-REGISTER-AND-ENGINEERING-AUDIT-2026-12-20.md). Current delivery is tracked in [PR #337](https://github.com/hamidyaghobi70-beep/infinyx/pull/337); the seller-delivery notice and 2-hour buyer objection state machine is tracked in [Issue #338](https://github.com/hamidyaghobi70-beep/infinyx/issues/338). Do not implement this archived tracker without reconciling it against those current sources.

# RINOVYX V1 — Integrated Execution Tracker

> **HISTORICAL SNAPSHOT — 2026-12-13.** This tracker records implementation state and acceptance evidence inspected on 2026-12-13. It is not the current V1 decision register or current PR status. Do not treat its old branches, PR dependencies, product limits, commission terms, or completion statuses as current. For current founder-approved scope and status, use `docs/audits/RINOVYX-V1-CANONICAL-DECISION-REGISTER-AND-ENGINEERING-AUDIT-2026-12-20.md`, `docs/rinovyx/RINOVYX-MASTER-REQUIREMENTS-AND-DECISIONS.md`, and PR #337.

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
- A provider-neutral S3-compatible SigV4 adapter in `src/storage/private-object-storage.ts` now supports short-lived PUT, GET, HEAD and DELETE URLs, HTTPS endpoint checks and constrained opaque object keys.
- Migration 072 adds private buyer receipt-evidence metadata and event history, forced tenant RLS, no direct runtime table privileges, and a token-bound SECURITY DEFINER recording function. It accepts only unexpired buyer tokens for confirmed/fulfilled storefront orders and validates order-bound object keys, allowed content types, a 5 MiB ceiling and SHA-256 metadata.
- The public buyer receipt endpoint is now implemented: it accepts a token-authorized raw file, checks MIME against file signatures, uploads to the private provider, verifies object length/content type/SHA-256 metadata with a signed HEAD request, removes failed/orphaned uploads with signed DELETE, and records the evidence as `submitted_unverified`.
- CI run `49039794446` (run #6231) for exact head `4c9e6dd7c621134bc1bfd341cb6ae0723399b5dc` completed successfully: all 10 jobs passed, including Node 22/24 across Ubuntu/macOS/Windows, PostgreSQL RLS, historical migration upgrade to 69 migrations, dependency audit and Keycloak/PostgreSQL BFF interoperability.
- Provider credentials are not configured in an approved private runtime, so the real bucket path still returns 503 until configured and verified in private staging. Buyer evidence retrieval/status history and independent payment verification are not implemented.
- A receipt upload or seller assertion must never be treated as independent payment verification.
- **Product image API status (PR #235):** migration 092 adds one private image asset per tenant-owned product with composite tenant/product FK, forced tenant RLS, JPEG/PNG/WebP metadata constraints, a 5 MiB ceiling, SHA-256 metadata and no PUBLIC table privileges. Authenticated `POST /store/products/:productId/image` and `GET /store/products/:productId/image` routes were added. Upload bytes are server-proxied; browser clients never receive the signed storage URL. Reads are also proxied through the authenticated API and revalidated against stored size, MIME signature and SHA-256.
- **Verified for product images:** a real PostgreSQL RLS integration test uses a mock S3-compatible HTTP provider to exercise PUT/HEAD, metadata commit, replacement, deletion of the replaced object, failed replacement cleanup while preserving the previous image, proxied GET delivery and cross-tenant read/upload denial. CI run `49127985964` and Browser E2E run `49127985984` both passed on exact head `033442001300cc54eaefc88a4444535eb857e2bd`.
- **Not verified for product images:** no actual provider bucket/credentials were configured or tested. The API remains fail-closed unless all S3-compatible settings are valid and an operator has set `RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED=true` after independently checking the bucket policy. This flag is an operator attestation, not automatic proof of privacy.
- The current image checks inspect JPEG/PNG/WebP structure and dimensions, but do not perform a full trusted decode/re-encode. There is no durable orphan-object reconciliation demonstrated. The seller-panel upload and authenticated preview control is now wired in PR #235; public storefront image rendering remains intentionally disabled.

Remaining acceptance:
- Configure provider credentials only in an approved private environment and verify upload, HEAD and DELETE behavior against the actual private bucket.
- Buyer-authorized evidence metadata/history retrieval and short-lived object-specific download URLs are implemented in migration 073 and the public API. Remaining acceptance is real private-provider configuration and staging verification, duplicate/idempotency handling, support review transitions and authoritative payment verification. Keep evidence submitted/unverified until an approved source confirms payment.
- Expand tests for unauthorized/cross-tenant access, invalid and oversized files, duplicate submissions, provider failures and evidence lifecycle.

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
- CI run `49039794446` (run #6231) passed all 10 jobs for exact head `4c9e6dd7c621134bc1bfd341cb6ae0723399b5dc`, including Node 22/24 on Ubuntu/macOS/Windows, PostgreSQL RLS, historical upgrade to 69 migrations, dependency audit and Keycloak/PostgreSQL BFF interoperability.
- Receipt evidence upload implementation and migration 072 are included in the green run above; the real provider secret/configuration and device-level validation remain private-pilot tasks.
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
- For private product images, verify a real private provider bucket in staging, add a trusted decode/re-encode pipeline and durable orphan-object reconciliation before enabling uploads. Seller-panel upload UX and authenticated private preview are implemented and covered by tests. Public storefront image rendering remains a separate future acceptance item and is not enabled in V1.

## Latest execution update — 2026-12-13

- Added migration 072 and a token-authorized buyer receipt upload API with post-upload provider verification and cleanup. The endpoint records evidence only as submitted/unverified.
- Added PostgreSQL integration assertions for forced RLS, runtime-role table denial, function ACLs, token expiry/order-state binding and metadata validation.
- PR #235 adds the separate private product-image backend path, migration 092, server-proxied upload/read delivery, SHA-256 integrity checks, replacement cleanup and cross-tenant PostgreSQL integration coverage. Its exact head `033442001300cc54eaefc88a4444535eb857e2bd` passed CI run `49127985964` and Browser E2E run `49127985984` (all ten CI jobs passed). The integration provider is mocked; no real S3/R2 bucket was contacted.
- PR #235 remains Draft and depends on PR #233's migration sequence (084–089, 091, 093). Integrate #233 first, then rebase/synchronize #235 and reconcile the migration ledger to 89 total records before combined acceptance.
- Updated historical migration-upgrade CI from 68 to 69 current migrations; run #6231 passed all 10 jobs on exact head `4c9e6dd7c621134bc1bfd341cb6ae0723399b5dc`.
- Current policy remains unchanged: public checkout returns 503; no merge, deployment, production migration, real payment or outbound marketing.

## Global execution and release constraints

- Use synthetic data and free/local resources during implementation.
- Preserve private-by-default behavior and fail-closed security boundaries.
- Do not merge, release, deploy, migrate a production database, activate public checkout, send outbound marketing, incur paid infrastructure costs, or perform real financial operations under the standing engineering authorization.
- The V1 implementation is ready for end-stage Founder review only after all eight workstreams meet their acceptance requirements and the evidence is attached to the development PR.

## Latest execution update — 2026-12-13 (buyer evidence retrieval)

- Added migration 073 with a SECURITY DEFINER read function bound to the same unexpired buyer confirmation token and exact evidence ID. It returns only receipt status, type, size, submission time and append-only event history; the runtime role receives function execution only, not direct table access.
- Added a buyer-token-authorized receipt retrieval endpoint with strict bearer-token and UUID validation, no-store/no-referrer headers, a dedicated rate limit, and a 60-second object-specific signed download URL. The raw object key is removed from the JSON metadata response. Seller-facing routes do not gain access.
- Added API tests for buyer-authorized evidence metadata/history, short-lived download URL issuance, token hashing and malformed request rejection. PostgreSQL integration tests verify token/expiry/evidence binding and function grants.
- Migration count at this point was 70. CI run `49076700707` (run #6243) completed successfully for exact code head `02f667f6a2cd6298baa5c24bcef3b352012726c2`: all 10 jobs passed, including Node 22/24 on Ubuntu/macOS/Windows, PostgreSQL RLS, historical migration upgrade, dependency audit and Keycloak/PostgreSQL BFF interoperability. Subsequent migration 074 raises the current count to 71.
- This closes buyer-authorized evidence metadata retrieval and short-lived download-link issuance in code; it does not verify payment, configure the private storage provider, or prove a real bucket/device flow. Provider configuration and real private-staging validation remain outstanding.
- Public checkout remains `503 mediated_checkout_not_ready`; evidence status remains unverified. No production migration, deployment, release, public activation, or real-money action is authorized or performed.

## Founder policy guard — DEC-FIN-09 (2026-12-09)

- The V0.1 settlement deadline is 24 hours from the immutable database-recorded seller customer-payment receipt timestamp. Expiry routes the obligation to manual finance review only.
- Automatic store suspension and automatic growth-service restriction are prohibited in V0.1. Do not implement or activate a suspension worker, scheduler, claim loop or suspension processor.
- Any future access restriction requires a separate Founder decision and operational authorization, valid notice, human review, appeal and restoration safeguards.
- The dormant commission-suspension outbox and lease functions are not operational authorization. They must not be activated under the current V0.1 policy.
- The approved V2 category commission schedule and gross-before-store-discount basis are recorded in `docs/RINOVYX-COMMISSION-RATE-REVIEW-2026-12-12.md`; older draft text claiming no Founder-approved rate is superseded for the V2 pilot.
## Policy reconciliation implementation — DEC-FIN-09

- Corrected the V0.2 settlement policy draft to match the Founder-approved V2 commission schedule and gross-before-store-discount basis, and to specify manual finance review after the 24-hour due deadline.
- Disabled `POST /commission/suspensions/start` in V0.1 with `404 commission_suspension_not_enabled_in_v01`; the command no longer creates an arrears-based access restriction. The reactivation path remains only as a restoration safeguard for legacy records.
- Added regression coverage for the disabled start command and documented the policy boundary in the suspension runtime and architecture design records.
- No suspension worker, scheduler, worker role, claim loop or automatic restriction is implemented or activated. The 24-hour deadline remains a manual finance-review trigger under DEC-FIN-09.
## Manual finance review queue — 2026-12-13

- Migration 074 adds a read-only platform-finance function that lists due seller receipt events after the database-owned 24-hour deadline. It requires the existing `platform.finance.settlement.read` permission and runs under the dedicated `infinyx_platform_finance_executor` role.
- `GET /api/platform/finance/commission-reviews` exposes only review identifiers, tenant/order/receipt IDs, receipt time, due time, customer-payment amount/currency, order status and queue state. It exposes no buyer PII or object key and performs no financial or merchant-access mutation.
- The endpoint is a manual-review aid, not proof of non-payment. Review acknowledgement/resolution and notice delivery are not yet implemented. No worker, scheduler, automatic suspension or access restriction is activated.
- Migration count is 71. CI run #6275 (`49078153600`) passed all 10 jobs on code head `9254f1c4e662077ea020317ea1ffd3b903833e1e`, including PostgreSQL RLS, migration upgrade, Node 22/24 across Ubuntu/macOS/Windows, dependency audit and Keycloak/PostgreSQL BFF interoperability.
## Checkout blockers reaffirmed — 2026-12-13

- The public storefront POST remains fail-closed with `503 mediated_checkout_not_ready`.
- Before any private pilot checkout, implement platform-mediated buyer/seller messaging and delivery-data exchange; verified seller receiving-account onboarding and versioned instructions; authoritative customer-to-seller payment verification; idempotent order submission with recoverable buyer token; and end-to-end cancellation/return/refund/complaint tests.
- The storefront flow must never tell buyers to contact sellers directly. No unverified seller bank/Sheba details may be displayed to buyers. A screenshot or seller assertion alone is not authoritative payment verification.
- These are release blockers, not reasons to bypass the security gate. No checkout activation, real payment collection, deployment or public launch occurred.


## Latest CI verification — 2026-12-13 (migration 074 queue regression)

- Added `test/security/rinovyx-due-commission-review-queue-migration.test.ts` to verify the due review queue is permission-gated, read-only, database-clock-driven, bounded, and excludes buyer PII and object keys.
- Both CI runs #6285 (`49078820751`) and #6286 (`49078824585`) passed all 10 jobs on exact head `98cfbb046cbe9089f715e9f95ad4ad71b374726d`, including PostgreSQL RLS, historical migration upgrade, dependency audit, Keycloak interoperability and Node 22/24 on Ubuntu/macOS/Windows.
- Current migration count remains 71. This verifies the read-only manual finance queue only; it does not implement review acknowledgement/resolution, notice delivery, authoritative payment verification or private-provider staging.


## Buyer order-case workflow — 2026-12-13

- Added migration 075 with tenant-isolated buyer case records for cancellation requests, return requests and complaints. Buyer submission is authorized only by the existing unexpired order bearer token; only a SHA-256 token hash reaches PostgreSQL.
- Eligibility is enforced in the database against the current order and fulfilment state. Reason codes are constrained by case type. A partial unique index prevents duplicate active cases of the same type for one order.
- Buyer case history is token-scoped and exposes only case type, reason code, state, structured seller response and append-only event history. No buyer name, email, phone, address, free-text message, storage key or payment evidence is exposed.
- Seller review routes are tenant-authorized and accept only fixed response codes. Buyer follow-up is also token-bound and structured (`confirm_request`, `cannot_provide`, `withdraw_request`); withdrawing a case closes only the case record. They do not perform order cancellation, refund, payout, payment verification or access restriction.
- The seller panel now exposes the case list and structured response controls for storefront-origin orders. It explicitly states that case closure does not cancel the order or refund money.
- Added a buyer-facing `/order-support` page. It accepts the bearer token in a password field (not URL/localStorage), uses Authorization headers, no-store/no-referrer protections, and offers structured request/reply choices without free-text contact exchange. The explicit `closed_no_order_change` response closes only the case record and does not claim the underlying order was cancelled or refunded.
- Added API boundary and migration-contract tests; authenticated and public routers are mounted. Migration count is now 72.
- CI run #6377 (`49080666641`) passed all 10 jobs on exact head `592272492a46c8820de465922fcc0e1522c3c2f6`: full unit/API suite, security suite, migration-source validation, PostgreSQL RLS, historical migration upgrade to 72 migrations, Keycloak/BFF interoperability, dependency audit and Node 22/24 on Ubuntu/macOS/Windows.
- Remaining: notification delivery, authoritative cancellation/refund operation and appeal/reopen policy. Buyer support page is implemented; the buyer token still cannot be issued in a live flow while checkout remains disabled. A green CI run does not enable checkout. This is structured case intake and response, not free-form chat or a shipping address relay.


## Latest execution update — 2026-12-13 (marketing destination safety)

- Tightened the local Smart Marketing Agent destination policy: campaign drafts now accept only HTTPS URLs on the exact `rinovyx.ir` domain or its subdomains. Credentials, custom ports, HTTP, lookalike domains and seller-controlled external destinations are rejected.
- When no approved RINOVYX storefront URL is available, the agent emits only a neutral CTA directing customers to the official RINOVYX storefront path. It no longer suggests contacting the seller or requesting a direct seller link.
- Added regression tests for direct-domain bypass, insecure URLs, lookalike domains, credential-bearing URLs, and the mediated CTA. No external AI, Meta publishing, outbound messaging or paid service was activated.
- CI run #6383 (`49082313065`) passed all 10 jobs on exact code head `ca756e48b5226b285b22709a8c6ebdde127c368a`, including historical migration upgrade, PostgreSQL RLS, Keycloak/BFF interoperability, dependency audit and Node 22/24 on Ubuntu/macOS/Windows.
- DEC-FIN-09 remains enforced by the read-only manual review queue and disabled suspension-start route. A separate inconsistency remains in the immutable seller-facing V2 terms text: its settlement clause still describes automatic sales suspension. Historical V2 terms and acceptance records must not be edited. Correcting this requires a new immutable policy version, unchanged approved category rates, an explicit manual-review-only clause, and seller re-acceptance before it can govern new orders. No new financial/legal policy version is created without Founder approval.
- Public checkout remains disabled. No merge, deployment, production migration, real-money action or public marketing was performed.


## Founder-approved V1 money-flow correction — 2026-12-13

**Authoritative decision:** buyer and seller settle product purchases directly with each other. RINOVYX never receives, routes, holds, verifies, refunds or disburses buyer purchase funds. RINOVYX records seller-reported sale facts, calculates its commission, and receives only its own commission and subscription revenue.

- Updated the V1 essential scope to supersede mediated checkout, buyer receipt verification, seller receiving-account verification and seller payout as V1 requirements.
- Updated the storefront order-flow contract: storefront is catalog/enquiry/order-intent only; seller owns buyer payment collection and all product-sale fulfilment obligations.
- Marked the mediated-checkout security gate as historical/superseded for V1 while retaining applicable privacy, tenant-isolation, audit, idempotency and safe-failure requirements.
- No personal IBAN or other banking identifier is stored in repository documentation or source code.

### Required engineering work after this decision

1. Audit and isolate legacy buyer receipt upload, payment submission/verification, seller settlement/payout and 24-hour suspension concepts. Ensure none are active V1 flows or described as launch requirements.
2. Define and implement seller-side sale recording with immutable IRR snapshots, category/policy version, gross-before-discount commission basis, acquisition provenance, actor and timestamps. Distinguish seller-reported facts from independently verified facts.
3. Implement the platform-revenue ledger for seller commission payments and subscription receipts only. Keep receivables, payment evidence, reconciliation and audit history separate by revenue type. No live bank transfer or payment provider is enabled without separate approval.
4. Reconcile commission rates against the latest Founder-approved source of truth and immutable seller policy acceptance. Do not silently apply the V2 pilot schedule to V1.
5. Re-scope public storefront POST as enquiry/order-intent only or keep it disabled; add explicit buyer-facing language that purchase payment is arranged directly with the seller and is not processed by RINOVYX.
6. Add integration/security tests for direct-settlement boundaries, no buyer funds in platform ledgers, commission-only platform receipts, subscription receipts, tenant isolation, idempotency, currency IRR integer precision, and privacy.
7. Complete legal/tax review for operating as a natural person before enabling public commercial collection of RINOVYX's own commission/subscription revenue.

### Current release state

- PR #212 remains Draft and unmerged.
- Public order submission remains fail-closed until re-scoped and tested.
- Existing buyer receipt evidence and mediated-finance code is legacy implementation, not proof that the approved direct-settlement V1 flow is complete.
- Public release remains blocked pending end-to-end acceptance, staging verification, mobile/device checks, backup/restore evidence, security review, production configuration review, and explicit Founder release approval.


## Direct-settlement implementation inspection — 2026-12-13

Verified in current code:
- Seller-side POST /store/orders creates tenant-owned draft sale/order records with integer minor-unit amounts and item snapshots.
- Seller-side POST /store/orders/:orderId/payment-receipt records the seller's assertion that the buyer paid directly to the seller; database owns the timestamp and the operation is idempotent. This is an attestation, not bank verification by RINOVYX.
- Commission assessment currently requires a matching seller-recorded customer-payment receipt event, a fulfilled eligible order, immutable financial snapshots and accepted commission policy. This is conceptually compatible with direct buyer-to-seller payment, but policy-version/rate reconciliation and full acceptance tests remain mandatory.
- Merchant commission payment submission and platform finance verification routes are for money owed to RINOVYX, not buyer purchase funds.
- The public storefront page copy was updated to say buyers pay sellers directly and RINOVYX does not receive or process purchase money. A regression assertion was updated accordingly.
- Subscription catalog currently leaves every plan in draft with no price version, entitlement version or effective date. The PostgreSQL subscription payment adapter is explicitly dormant and is not wired to an API/provider. Therefore subscription purchase is not launch-ready.
- No subscription API router is currently mounted in the RINOVYX API router list.

Remaining direct-settlement release work:
1. Reconcile the commission runtime's V2 terms dependency with the actual approved V1 commercial contract and ensure old policy versions are not accidentally published to new sellers.
2. Verify the seller-side order/sale record can be created and completed without buyer checkout or buyer receipt upload; ensure sale capture, fulfilment, seller attestation, commission assessment and commission payment form one tested path.
3. Add commission and subscription revenue accounting as separate platform-receipt classes; finish subscription invoice issuance, payment submission/reconciliation and entitlement activation before offering paid plans.
4. Decide and implement the approved V1 commission schedule/version and current subscription plan/pricing/entitlement catalog; do not activate draft plans or silently reuse V2 terms.
5. Keep legacy buyer receipt upload/status and mediated checkout endpoints inaccessible for V1 unless a separately approved use case remains. Public order POST is still 503.
6. Complete automated tests and staging verification for the updated storefront disclosure and direct-settlement journey. CI for the latest commits is pending at time of tracker update.


## PR dependency graph inspection — 2026-12-13

Fresh GitHub state:
- PR #201 remains open and Draft; its head is the current base branch commit used by PR #212.
- PR #202 remains open and Draft; it documents the older mediated-commerce contract and must be marked superseded or replaced before its contents are treated as V1 authority.
- PR #209 remains open and Draft; it contains commission-policy V2 alignment and must be reconciled with the final V1 commission contract and no-automatic-suspension rule.
- PR #212 remains open, Draft and unmerged; it is based on the integration branch at PR #201's current head.

Release consequence:
- Do not merge PR #212 as a shortcut. First reconcile the stacked PRs and their authoritative contracts; ensure the integration branch includes only approved, non-conflicting policy and code.
- The direct-settlement V1 decision in the current head supersedes any contrary mediated-payment text in PR #202 or its descendants.
- The V1 commission version, category rates, payment due/review wording and seller re-acceptance requirements must be frozen in one authoritative version before commercial activation.


## V1 direct-settlement policy implementation update — 2026-12-13

Implemented in the integration branch (not deployed):
- Added immutable seller policy `pilot-2026-12-v3` with SHA-256 `bd926cf6d6ad09183b37d96dc00a7766743aef22561abc62127fbfc90b9672c0`.
- V3 carries forward the reviewed V2 category-rate rows and gross-before-store-discount basis, but replaces the old mediated-payment and automatic-suspension language with the Founder-approved direct buyer-to-seller settlement model.
- Added forward-only migration 077. It refuses duplicate V3 publication, validates the expected V2 source digest and rate-row count, copies rates into a new immutable version, and updates database validation so both historical V2 and new V3 assessments require the correct gross basis. Existing V1/V2 history is not rewritten.
- Commission policy read and acceptance now serve V3. Storefront publication requires explicit V3 acceptance; previous V1/V2 acceptance does not count as V3 consent.
- Seller payment-receipt endpoint now describes and returns a seller-reported, unverified attestation of direct buyer-to-seller payment. It no longer enqueues that customer payment into the legacy 24-hour finance-review/suspension outbox. Response explicitly states that RINOVYX did not receive the funds and that no independent verification occurred.
- Added policy fingerprint/content tests and migration 077 safety tests.

Important remaining code audit:
- Verify product-to-order-item category/rate snapshot population uses the newly accepted V3 policy version; do not assume V3 migration alone proves this path.
- Review legacy buyer receipt upload endpoints and remove them from V1 storefront journey if they are still exposed.
- Confirm platform finance review is scoped to seller commission payments owed to RINOVYX, not seller-reported buyer payment attestations.
- Run the full TypeScript, unit, PostgreSQL migration, RLS and end-to-end CI matrix against the latest head before considering this implementation verified.

No migration was run against any database. No merge, deployment, production activation or real payment was performed.


## Direct-settlement receipt and legacy finance-queue hardening — 2026-12-13

- The seller payment-receipt endpoint now persists only the seller's attestation that the buyer paid the seller directly. Its response labels the record as seller-reported/unverified, identifies the direct buyer-to-seller flow, and explicitly states that RINOVYX did not receive or independently verify funds.
- The endpoint no longer creates a 24-hour outbox job from the buyer-to-seller payment attestation. Its legacy due-date response fields are retained as null for compatibility.
- Migration 078 retires the old platform finance function that listed these buyer-payment attestations as 24-hour review work. It preserves platform-finance authorization and historical outbox rows, but returns an empty queue. It does not delete evidence or change historical records.
- Added API regression coverage for the seller-attestation boundary and migration coverage for the retired finance queue.
- A separate finance-review/reconciliation queue for seller commission payments owed to RINOVYX remains a release requirement; do not reuse buyer payment evidence for that purpose.


## Legacy buyer receipt route isolation — 2026-12-13

- Public buyer receipt upload, receipt evidence retrieval and buyer receipt-confirmation routes now fail closed with `buyer_receipt_evidence_not_in_v1` before database or object-storage access.
- Existing private receipt-storage code and historical migrations remain in the repository for historical compatibility, but these routes are not part of the V1 public buyer journey.
- Added regression tests confirming the disabled endpoints return 404 and perform no database or storage calls.
- Public buyer order-status lookup remains separate and privacy-minimized; public order submission itself remains disabled pending the non-payment enquiry/order-intent implementation.


## Subscription catalog reconciliation and CI checkpoint — 2026-12-13

- Read the current pricing source of truth: `docs/product/RINOVYX-PRICING-AND-QUOTA-POLICY-001.md` R0.3.0, catalog `2026-12-10.2`. It defines six Founder-approved design identities: Free, Base, Professional, Commercial, Enterprise and Special, with monthly capacity/price bands. It explicitly prohibits publication or activation until billing, entitlements, legal/accounting review and separate Founder activation approval are complete.
- The runtime catalog previously contained four obsolete identities (Basic, Professional, Pro, Business). It now matches the six-tier design identities. All six remain `draft`, with null price versions, entitlement versions and effective windows. No price, quota, checkout or billing capability was activated.
- The old four-plan price anchors and quarterly/semiannual/annual discount proposals in FIN-002 and the subscription billing contract are superseded by pricing policy R0.3.0. The current policy approves monthly design anchors only and no free trial or billing-period discounts.
- Subscription billing remains NOT IMPLEMENTED / NOT PROVEN: no subscription-specific migration, mounted authenticated subscription API, invoice issuance service, trusted payment provider adapter, refund execution adapter, renewal/expiry worker or paid entitlement activation is present.
- Latest full CI checkpoint at commit `a2a8e75637dd22e73fb7c88e2b3c01849f8921bc`: all 10 jobs succeeded, including Node 22/24 on Ubuntu, macOS and Windows, PostgreSQL historical migration upgrade, PostgreSQL RLS integration, dependency security audit and Keycloak OIDC/PostgreSQL BFF interoperability.

### Remaining critical release blockers after this checkpoint

1. Public storefront order submission remains disabled with `storefront_order_intent_not_ready`; the non-payment enquiry/order-intent flow and its buyer consent/privacy/idempotency controls are not implemented.
2. Seller-side order creation currently does not prove category/rate/policy snapshots are populated on order items. Do not claim commission assessment is end-to-end complete.
3. Commissionability of seller-originated sales outside the public storefront remains an unresolved Founder policy input; do not silently impose commission on those transactions.
4. Commission revenue payment evidence/reconciliation needs a dedicated workflow distinct from buyer-to-seller attestations. Subscription revenue accounting and billing remain separate and incomplete.
5. Physical mobile/device acceptance, private object-storage verification if retained, backup/restore evidence, production configuration review and legal/tax review remain outstanding.


## Direct-settlement storefront order intent implementation — 2026-12-13

- Implemented migration 079, `rinovyx_submit_direct_settlement_order_intent`, a dedicated public non-payment order-intent function. It creates a seller-side draft order with immutable product/category/rate/policy snapshots under the seller's accepted V3 terms. It does not create buyer receipt tokens, buyer payment evidence, checkout sessions or platform-held funds.
- Added explicit buyer acceptance of direct seller settlement and a separate affirmative consent to share the buyer's name/contact with the seller. The storefront form discloses that payment happens directly with the seller and that the seller owns fulfilment, payment confirmation and after-sales obligations.
- Added strict input validation, duplicate product rejection, quantity bounds, stock/availability checks, seller V3 policy acceptance requirement, per-store idempotency locking and request-digest conflict detection.
- Added a five-request/15-minute per-IP endpoint limiter and no-store/no-referrer response headers. The database idempotency ledger is not directly granted to public roles; access occurs only through the security-definer function.
- Added regression tests for successful direct-settlement intent submission, required consent, empty payload rejection and host isolation. Updated CI's migration ledger expectation to 76.
- The storefront UI now allows product selection, quantities and buyer contact details; it does not request or accept payment details or receipts.
- Seller order intent is persisted as a draft in the existing tenant-scoped order/customer model. No seller notification or new public status/receipt endpoint is added.
- Full CI passed at code head `3c4064fe1f9f39a2eda433b9fdec5041cdfa6126` (run `49094582449`): all 10 jobs succeeded, including Node 22/24 on Ubuntu, macOS and Windows, migration-source validation, historical PostgreSQL migration upgrade, PostgreSQL RLS integration, dependency security audit and Keycloak/PostgreSQL interoperability. Migration 079 has not been applied to any production database.


## Five-track V1 completion execution — 2026-12-13 (current disposition)

This section supersedes older tracker statements that the public order-intent path was still disabled. It records the current code/docs work and the remaining evidence gates.

### Track 1 — Order → seller confirmation → fulfilment → seller payment attestation → commission eligibility

- Public storefront non-payment order intent is implemented by migration 079 and the storefront router. It records a seller-directed draft order with product/category/rate/policy snapshots, explicit buyer direct-settlement acceptance, separate contact-sharing consent, stock validation and idempotency.
- Seller confirmation remains a distinct authenticated action and requires the explicit subtotal-only financial-scope acknowledgement for storefront orders.
- Seller fulfilment progresses through preparing → dispatched → completed; completion marks the order fulfilled. Added a router test for the full fulfilment progression and terminal replay rejection.
- Seller payment receipt endpoint records only seller-reported, unverified direct-payment attestation; it does not receive buyer funds or independently verify them.
- Commission assessment requires the persisted seller attestation, accepted policy, fulfilment, immutable financial snapshot and category/rate item snapshots.
- Fixed an eligibility defect: V1 direct settlement does not require buyer-received confirmation as a proxy for buyer payment. The commission API still separately requires the seller's persisted direct-payment attestation. Added a regression test for fulfilled orders without buyer-receipt confirmation.
- **Not yet proven:** one end-to-end PostgreSQL scenario spanning public intent, seller confirmation, fulfilment, seller attestation, commission assessment, statement close and ledger posting. Current router tests/mocks and pure domain tests are not a substitute for this integrated PostgreSQL acceptance test.

### Track 2 — Commission calculation and sale policy

- The accepted V1 seller policy remains immutable V3, carrying forward the reviewed category rate schedule and gross-before-store-discount basis.
- Category and rate snapshots are populated on public storefront order items by migration 079 and are carried into the assessment item evidence.
- Campaign attribution is not a commission eligibility condition.
- The calculation remains integer IRR with deterministic order-level rounding and item allocation.
- **Verified:** one-category V3 PostgreSQL assessment, accepted seller policy, immutable item/snapshot evidence, seller attestation gate, fulfilled-order eligibility, commission ledger assessment and idempotent replay.
- **Still outstanding:** mixed-category acceptance, every approved category rate in PostgreSQL, non-zero store-discount evidence and a test proving gross-before-discount commission basis when discounts are introduced. Current storefront confirmation is `legacy-subtotal-only-v1` with zero discount capture; seller-originated sales outside the storefront remain a separate policy question.

### Track 3 — Commission revenue and reconciliation

- Seller commission payment submissions remain submitted claims; tenant-facing verify/reject endpoints remain disabled.
- Added a deterministic pure bank-feed reconciliation matcher requiring exact reference, configured platform account, verified feed authenticity, exact integer IRR amount/currency and one-time transaction allocation. Added unit tests for exact match, missing/duplicate reference, wrong account, unverified evidence, amount/currency mismatch and duplicate transaction allocation.
- Added the commission revenue reconciliation contract. It defines the required atomic posting of bank evidence, payment-submission state, daily statement state and settlement_verified ledger entry.
- **Not implemented / not proven:** live trusted bank feed adapter, platform-only persistence/reconciliation service, immutable bank-event table/unique constraints, atomic database posting, actual platform finance role/RLS tests and PostgreSQL crash/replay acceptance. Pure matching is not bank verification. The no-human operating model makes automated bank-feed capability a release blocker; no provider/account was connected.

### Track 4 — Data retention and deletion

- Added proposed V1 retention/deletion policy with data minimization, separate contact-sharing consent, 30-day abandoned-intent cleanup proposal, 90-day cancelled-order contact cleanup proposal, 180-day post-fulfilment contact cleanup proposal, 12-month security-log proposal and a conditional ten-year financial-record baseline only where legally applicable.
- The schedule is explicitly provisional; the ten-year baseline is not a blanket requirement to retain all personal data. Online deletion, offline legal preservation, final destruction, encryption and restore-safe tombstones are specified.
- **Implemented in code:** buyer name/email/phone/notes are AES-256-GCM encrypted before persistence; plaintext columns are redacted, field-purpose AAD is used, and seller decryption is consent- and tenant-gated.
- **Not implemented / not proven:** production key provisioning/recovery, multi-key rotation, encryption audit for other personal data/logs, privacy request workflows, legal-hold archival, deletion jobs, backup tombstone replay and independent security validation. No production purge or retention worker is authorized.

### Track 5 — Iran legal and tax review

- Added a preliminary Iran-specific legal/tax issue-spotting memo. It separates seller-to-customer sales from RINOVYX commission and subscription revenue, identifies natural-person taxpayer registration as a distinct question from company incorporation, and records invoice/Taxpayer System questions.
- Reviewed the Electronic Commerce Law consumer disclosure requirements and personal-data rules, the Article 169 implementing regulation, Direct Taxes Act Article 95 and Commercial Code Article 13. A reproduced copy of VAT eleventh call circular 200/1405/67 states an effective date of 1405/10/01 for its described voluntary cohort; its authoritative original publication was not independently located and must be verified with the Tax Administration/adviser before reliance.
- **Not legal/tax clearance:** written advice is still required for the actual operating person/entity, taxpayer registration, commission characterization, VAT and invoice treatment, seller obligations, platform role, retention periods and any required license/permit. No statutory tax invoice or tax-system submission is enabled.

### Overall disposition

- Track 1: direct-settlement order-to-commission PostgreSQL acceptance passed; seller-panel UI and broader operational acceptance remain.
- Track 2: V3 policy, category snapshots and one-category commission assessment/replay passed; mixed-category, all-rate and non-zero-discount acceptance remain.
- Track 3: pure matcher and reconciliation contract implemented; trusted bank adapter, immutable bank-event persistence and atomic automated settlement posting remain blocked.
- Track 4: proposed retention schedule documented and buyer-contact encryption implemented in code; production key operations, deletion/legal-hold workflows and backup tombstones remain.
- Track 5: preliminary Iranian legal/tax research documented; written legal/tax opinion and confirmation of operating-person/entity status remain.

**V1 public commercial release remains NO-GO.** No production migration, live bank/provider connection, financial posting, tax invoice issuance, public activation, merge, release or deployment has occurred.


### CI verification after five-track changes

Historical note: the earlier CI result at head `5a69246b9231471968bf4ed126566451853e6dd9` is superseded by the later 2026-12-13 verification section below.


## 2026-12-13 — Direct-settlement E2E, encrypted buyer contact, and release gates

### Completed in code and verified

- Added a real PostgreSQL acceptance journey: public order intent → seller subtotal-scope confirmation → fulfilment preparation/dispatch/completion → seller-only payment attestation → V3 commission assessment → one commission-assessed ledger row → idempotent assessment replay.
- The acceptance test proves commission assessment does not depend on a buyer-reported receipt or platform receipt of buyer funds. The seller attestation remains explicitly `seller_reported_unverified`.
- Fixed snapshot persistence ordering: item-level financial evidence is inserted before the immutable snapshot header, satisfying OFG-02 append-only constraints.
- Retired legacy buyer receipt upload, buyer receipt confirmation, and buyer token status endpoints with fail-closed 404 responses. Migration 080 revokes the old mediated-checkout/buyer-receipt SQL functions from PUBLIC and `infinyx_app`; historical tables remain preserved.
- Migration 081 adds AES-256-GCM encrypted buyer name/email/phone/notes storage. Plaintext columns are constrained to redaction placeholders/null. A field-purpose AAD binds each encrypted field; the order-intent idempotency digest is keyed and domain-separated. The legacy plaintext migration guard fails closed if private-contact rows already exist.
- Added a seller contact retrieval endpoint that requires authenticated tenant membership, the dedicated `order.buyer_contact.read` permission, and explicit buyer contact-sharing consent. The route sets `Cache-Control: no-store`; owner/admin/manager may read PII while editor/viewer are denied. The database function returns ciphertext only; decryption occurs in the server API.
- Added key-operations documentation. The server secret `RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY` is mandatory; absent/malformed configuration returns 503. No production key was generated, committed or provisioned.
- Updated the historical migration upgrade workflow's expected count to 80 after migrations 080, 081 and 082. Migration 082 revokes PUBLIC execution from the three bearer-token buyer order-case SECURITY DEFINER functions and grants execution only to `infinyx_app`; the public HTTP routes still validate expiring tokens through the application runtime.

### Verification

Full CI passed at exact code head `ce888b7b07069f0473b467bc7478dfbfda563ee5` (run `49097288602`): all 10 jobs succeeded, including Node 22/24 unit/API/build/smoke matrices across Ubuntu, macOS and Windows, PostgreSQL historical migration upgrade, PostgreSQL RLS integration, dependency security audit and Keycloak OIDC/PostgreSQL interoperability. The PostgreSQL suite ran 9 integration files successfully, including the new direct-settlement order-to-commission acceptance journey.

### Remaining release blockers

1. **Automated commission bank reconciliation:** matching rules are implemented and tested, but no verified bank-feed provider/account integration is connected. Bank Melli coverage, legal eligibility, provider fees and webhook/statement authenticity must be confirmed. Do not use unofficial/reverse-engineered banking endpoints. No settlement is auto-verified and no real ledger settlement posting is enabled from untrusted input.
2. **Retention execution:** the data-retention schedule is documented as provisional. Automated purge, legal-hold handling, deletion-request workflow and backup tombstone replay are not activated pending legal confirmation of retention periods.
3. **Encryption operations:** provision and recover the production encryption key; implement multi-key rotation/re-encryption; wire the seller panel to the new contact endpoint; audit all other personal-data fields and logs.
4. **Legal/tax:** the Iran legal/tax memo is issue-spotting research, not a signed legal opinion. The reproduced VAT circular's authoritative original was not independently located. Obtain written Iranian legal/tax confirmation of natural-person operation, intermediary/commission classification, invoicing, VAT and tax-registration obligations before public paid activation.
5. **Public readiness:** full mobile/device acceptance, production backup/restore, operational monitoring, incident response, customer support/complaints and legal terms acceptance remain release gates.

No production database migration, bank connection, real financial verification, merge, release or deployment has been performed. PR #212 remains Draft.


## Seller image UX and seller panel completion — 2026-12-13

- PR #235 now connects the seller product list to the private image API. Product owners with the existing product-update permission can upload JPEG/PNG/WebP files up to 5 MiB. The browser sends the file to the same-origin authenticated API with the session CSRF token; the browser never receives an object-storage URL or key.
- Product thumbnails are loaded through the authenticated same-origin read endpoint. Missing images and unavailable storage fail closed. Added a seller UI contract test for accepted types, size guard, CSRF header, private preview path and unavailable-storage messaging.
- Exact PR #235 head `2181a6bfbbc05fbe51e5cf93462464933b95a2f3` passed CI run `49151682336` (all 10 jobs) and Browser E2E run `49151682342`.
- PR #238 seller panel was aligned to the approved deep-purple, silver-white and cyan palette without replacing the approved R monogram. Exact head `ab9a05060b15d08100580f6a86929ae829647fbe` passed CI run `49152025522` (all 10 jobs) and Browser E2E run `49152025378`.
- PR #238's membership authorization migration was renumbered to 094 to avoid collision with PR #233's 084–089, 091, 093 sequence and PR #235's 092. The combined migration path is now 084–094, with 090 already present in the integration baseline.
- Integration dependency order remains #233 → #235 → #238. The branches have not been merged or rebased together; combined migration-history, shared-file and cross-PR integration tests remain mandatory. No provider bucket was configured, no production migration was run, and no deployment or public activation occurred.


## Cross-PR integration dependency and overlap audit — 2026-12-13

All five active implementation PRs target `integration/rinovyx-v1-technical-candidate-20261213`. Their standalone CI results do not prove a combined tree. A filename-overlap audit found:

- #233 ↔ #234: CI and browser E2E workflow files.
- #233 ↔ #235: CI and browser E2E workflow files, plus PostgreSQL RLS integration tests.
- #233 ↔ #238: CI and browser E2E workflow files, tenant router, tenant transaction persistence, PostgreSQL RLS integration tests, security audit sink tests and tenant transaction tests.
- #234 ↔ #235: CI and browser E2E workflow files, plus `public/index.html`.
- #234 ↔ #238: CI and browser E2E workflow files, `public/index.html`, browser E2E script and API app tests.
- #235 ↔ #238: CI and browser E2E workflow files, `public/index.html` and PostgreSQL RLS integration tests.
- #233 ↔ #237: marketing-agent router test only. #237 is the parent marketing workstream; #239 was merged into #237's branch, not directly into the integration base.

Recommended controlled integration order: #233 → #234 → #235 → #238, with #237 handled as a separate marketing integration after checking its single shared test file. Preserve the current standalone green commits as immutable evidence, then synchronize each subsequent branch to the updated integration candidate and resolve shared files explicitly. Re-run the complete CI and browser E2E matrix on the combined candidate. Do not fast-forward or merge any implementation PR solely because its standalone checks are green.

This audit is a dependency map, not an integration or merge operation. No branch was force-updated, no PR was merged, and no production or shared database was changed.


## PostgreSQL 17 full-chain rehearsal and cross-platform validation — 2026-12-25

### Exact candidate

- Branch: `integration/rinovyx-v1-staged-finance-20261222`
- Exact verified candidate head: `9e59ccabf990ba6a66150dde9fd4046ca7d1de0c`
- Active candidate PR: #365 — https://github.com/hamidyaghobi70-beep/infinyx/pull/365
- PR #365 remains Draft and unmerged. This validation does not authorize merge or deployment.

### Completed engineering corrections

- Corrected PostgreSQL ownership transitions for SECURITY DEFINER functions across the finance, buyer-wallet, fee-checkout, review, order-claim, seller-acceptance and product-image-cleanup migrations. Where a function is owned by a dedicated executor, ACL changes and function comments now execute under that owner; temporary SET-role/schema privileges are reset and revoked after use.
- Added temporary, narrowly scoped EXECUTE grants to the migration session only where PostgreSQL requires permission to attach a trigger to a function whose PUBLIC execution has been revoked. Those grants are revoked immediately after trigger creation.
- Changed product-image-cleanup executor/worker role provisioning to create-only, fail-closed behavior. The migration no longer attempts ALTER ROLE on SUPERUSER attributes, and it refuses to adopt pre-existing roles with unknown attributes.
- Completed seller fee-checkout acceptance permissions with column-level reads only for the ledger evidence and tenant membership fields required by the function/trigger. PostgreSQL RLS integration tests now pass.

### Verified automated evidence on exact candidate head

- PostgreSQL 17 full migration rehearsal — run `51712174610`: **success**. The complete 187-migration chain applied under the isolated least-privilege migration runner; connection identity verification, exact ordered migration ledger verification and rerun idempotency all succeeded.
- CI — run `51712174709`: **all 9 jobs succeeded**, including Node 22/24 suites, Ubuntu/macOS/Windows coverage, PostgreSQL RLS integration, historical migration upgrade, Keycloak OIDC/PostgreSQL BFF interoperability and dependency security audit.
- Browser E2E — run `51712174618`: **both jobs succeeded**, RTL browser coverage and WebKit/Safari-engine coverage.
- Core Engine v1 — run `51712181300`: **Ubuntu, Windows and macOS all succeeded**.
- Authenticated-principal security tests — run `51712181355`: **success**.

### Environment and release boundaries

- The PostgreSQL 17 migration rehearsal used disposable CI containers. It did not apply migrations to Neon staging or Production.
- Neon staging migration ledger remains untouched by this rehearsal. The guarded Neon workflow uses the existing elevated `rinovyx_app` LOGIN only as a migration credential; it is not the runtime identity. A pre-migration step now provisions/verifies `infinyx_app` as a NOLOGIN privilege-group role. A separate low-privilege runtime LOGIN (proposed `rinovyx_runtime`) is still required before deploying the application. The disposable CI runner `rinovyx_migrator` is not present on Neon and is not the identity used by the current Neon workflow. Do not use `rinovyx_app` as the runtime application identity.
- A previously exposed Neon database credential must be treated as compromised and rotated if that has not already been completed. Do not place the raw credential in chat, logs or source control.
- No production migration, merge, deployment, live payment, bank connection or real-money transaction was performed.
- Automated green checks are not a substitute for the required independent DeepSeek security review, legal/tax sign-off, production secret/key rotation and operational readiness checks.

### Remaining release blockers

1. Reconcile Neon staging roles and workflow secret configuration, then run a separately authorized staging rehearsal; do not apply migrations to the existing staging branch until role identity and least privilege are proven.
2. Confirm rotation of the previously exposed Neon credential without disclosing it.
3. Complete independent DeepSeek review of security-sensitive changes and resolve any findings with evidence-based tests.
4. Finalize legal treatment of fee recognition, cancellations, non-delivery, valid disputes and statutory refunds before enabling any real-money path.
5. Complete production encryption-key provisioning/rotation, backup/restore, monitoring, incident response, support/complaints and legal acceptance gates.



### Read-only Neon staging identity audit — 2026-12-25

A separate read-only query was run after the isolated PostgreSQL rehearsal; no Neon settings, roles, secrets or data were changed.

- Project `still-star-62000138`, branch `br-winter-queen-bglz74wu`, database `rinovyx_test`.
- `current_user = session_user = rinovyx_app`.
- `public.pgmigrations` contains 0 rows; no application migration has been applied to this Neon staging database.
- `rinovyx_migrator` is absent.
- `rinovyx_app` is a LOGIN role with `CREATEROLE`, `CREATEDB` and `BYPASSRLS`, and is a member of Neon-managed `neon_superuser`. It must not be used as the production/runtime application identity.
- Staging remains blocked until a dedicated, least-privilege migration/runtime role arrangement and the matching GitHub Actions secret are deliberately configured and independently verified. Do not create or alter Neon roles, rotate credentials or apply migrations as part of this read-only audit.


### Neon migration guard hardening — 2026-12-25

- The guarded Neon workflow now requires both the repository variable `RINOVYX_ENABLE_NEON_STAGING_MIGRATIONS=true` and the exact manual confirmation `RUN-RINOVYX-NEON-STAGING-MIGRATIONS`; the push-trigger path also requires its dedicated trigger file and commit marker.
- Before applying any migration, the workflow provisions `infinyx_app` only if absent, verifies that it is NOLOGIN, non-superuser, non-CREATEROLE, non-CREATEDB, non-BYPASSRLS and has no inherited role memberships, and fails closed rather than altering an existing role.
- A static security test now covers the manual gate, repository-variable gate, migration-only credential boundary, role provisioning order and fail-closed checks.
- These are workflow/code/documentation changes only. The Neon workflow was not dispatched, the enable variable was not changed, no Neon role or secret was modified, and no Neon migration was applied.


### Independent review preparation — 2026-12-25

- Prepared `docs/audits/RINOVYX-DEEPSEEK-SECURITY-REVIEW-PACKET.md` for the required independent DeepSeek review. It includes the current candidate scope, security-sensitive migrations, role/RLS questions, financial invariants, automated evidence and a required findings format.
- DeepSeek review has **not** been performed or received yet. No claim of independent approval is made.


### Product image limit reconciliation — 2026-12-26

The 5 MiB limit mentioned in the historical PR #235 / migration 092 snapshot above is not the current V1 product-image limit. Current code in `src/api/rinovyx-store-router.ts` enforces **10 MiB per product image** and **100 MiB aggregate per store**; the public storefront image path accepts the same 10 MiB product-image ceiling. The separate buyer receipt-evidence upload remains capped at 5 MiB. Do not conflate receipt evidence with seller product media.
