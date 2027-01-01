> **JANUARY 2027 SUPERSESSION NOTICE — ARCHIVED SCOPE AUDIT.** This 2026-12-19 scope inventory is already archived, but its 2026-12-20 supersession note and references to the buyer-paid deposit, 93% seller remainder, two-hour objection window, eight-category buyer-fee model and three assistants are themselves superseded. Current V1 direction: seller-paid flat 7% commission at seller acceptance on final discounted merchandise value (tax/shipping excluded), buyer pays seller directly, RINOVYX-funded buyer credit is separate with a seller receivable, and RINA marketing assistant only. No RINOVYX-managed two-hour delivery deadline applies. Preserve the historical audit and its non-conflicting technical evidence only.

> **ARCHIVED / SUPERSEDED FOR THE CURRENT V1 MODEL (2026-12-20).** This audit describes the 2026-12-19 direct-settlement / seller-reported-sale model and its then-current assumptions. Do not use it as the operative V1 contract. The current model is defined by `docs/product/RINOVYX-V1-FOUNDER-APPROVED-CURRENT-MODEL-2026-12-20.md` and `docs/audits/RINOVYX-V1-CANONICAL-DECISION-REGISTER-AND-ENGINEERING-AUDIT-2026-12-20.md`. In particular, the current 50-product default / reviewed path up to 100, flat 7% buyer-paid refundable deposit, 2-hour buyer objection window, eight categories and three assistants supersede conflicting statements below. This file is retained as historical audit evidence only.

# RINOVYX V1 — Scope Inventory and Version Boundary

- Repository: `hamidyaghobi70-beep/infinyx`
- Audited branch: `work/rinovyx-marketplace-v1-20261219`
- Audit date: 2026-12-19
- Related public-marketplace PR: #333
- Status: scope audit and implementation guidance; not a production or release approval.

## Executive decision

Keep V1 focused on a Persian, RTL, mobile-first marketplace for small and home-based businesses. V1 is free to join and commission-based. Buyers discover products in RINOVYX and contact the seller; buyer and seller complete product payment and fulfilment directly. RINOVYX records sale reports and calculates its own commission receivable. RINOVYX is not the buyer's payment processor, wallet, escrow, delivery operator, refund payer, or seller-proceeds custodian.

This audit does not delete, drop, archive, or disable repository capabilities. Anything outside V1 is marked **deferred / retain** so it remains available for a later version. Existing migrations and historical records must remain intact.

## Status meanings

- **Existing foundation**: code, API, schema, migration, or UI exists in the audited branch; this alone does not prove production readiness.
- **Designed, incomplete / verify**: a contract or partial implementation exists; finish acceptance work before calling it ready.
- **Add for V1**: required by current product decisions and must be implemented or wired into existing foundations.
- **V1 excluded — retain for later**: do not expose as a V1 launch promise or activate in this release; keep source, migrations, contracts and data.
- **Remove from V1 experience only**: hide or omit from V1 navigation/flows without deleting code, schema, migrations or records.

## 1. Designed or already present

| Capability | Repository evidence | Audit result |
|---|---|---|
| Seller authentication, tenant isolation, permissions | Existing identity/security boundaries and tenant authorization; seller panel capability map | Existing foundation; preserve and test every marketplace operation against tenant ownership. |
| Seller panel and navigation | `public/index.html`, `public/rinovyx-seller-panel.css`, `public/rinovyx-seller-navigation.js`; seller panel UX map | Existing foundation. Keep its layout and visual language; add only V1 actions. |
| Store profile and product CRUD | Migration 023 and seller APIs/panel | Existing foundation; public marketplace must consume real published data rather than demo cards. |
| Inventory and availability | Migration 061; seller panel map says product inventory update is available | Existing foundation. Verify stock history, atomic decrements, manual adjustment reasons, zero-stock visibility, concurrency and cancellation/return restoration. Never infer a sale or commission from stock changes alone. |
| Orders and fulfilment | Migrations 026, 047–049, 062, 064–065, 079; existing order/fulfilment APIs | Existing foundation, but old checkout/payment journeys must not be confused with current direct settlement. Reuse safe order-intent capability. |
| Category commission and seller terms | Migrations 034, 050, 053, 056–057, 060, 077; commission policy/assessment contracts | Existing foundation. Final category percentages remain a separate commercial decision; do not invent or hard-code rates in this scope pass. |
| Commission statements, evidence and dispute foundations | Migrations 030–037, 041–046, 074; seller panel map | Existing foundation / verify. Reconcile balances and records with direct seller-to-buyer settlement and RINOVYX's separate commission receivable. |
| Suspension and audit trail | Migrations 035, 040, 042–046; suspension contracts and worker designs | Designed and partly implemented. Verify trigger, timing, appeal and restore path before calling automatic suspension launch-ready. Preserve private-panel access and all records. |
| Acquisition provenance | Migrations 055, 059, 076, 084; trusted storefront attribution spec | Existing foundation / verify. Capture known sources for analytics only. Unknown stays unknown/direct; source must not alter commission eligibility or rate. |
| Smart Marketing Agent / Rina foundations | Existing marketing-agent workstream, API and product contracts | Existing foundation, but V1 exposes only agreed lightweight, low-cost product marketing assistance. Do not fork its logic in marketplace UI. |
| Public marketplace shell | `public/marketplace.html`, routes in `src/api/app.ts`, tests in `test/api/app.test.ts`; PR #333 | Implemented as a static shell only. Product/store examples are placeholders; this is not a live catalogue. |
| Direct-settlement order intent | Migration 079 | Existing foundation. Captures seller-directed order request with explicit direct-settlement and contact-sharing consent; does not collect buyer payment. |
| Persian RTL / responsive visual direction | `public/marketplace.html` and seller panel assets | Partially represented. Keep all V1 screens Persian-only, RTL, responsive, colourful and approachable. |

## 2. Add or finish for V1

1. **Real marketplace data wiring**: replace demo product/store/category cards with published, approved seller/product data. Hide empty sections cleanly. Never show demo content as real stock, price, rating or seller.
2. **Public store and product pages**: stable shareable URLs, seller profile, product details, clear price/unit, availability, images and direct seller contact or seller-directed order intent. No misleading platform-checkout language.
3. **Search and category filtering**: simple in-marketplace search and category browsing only. No public-web search engine or advanced ranking.
4. **Seller onboarding and publishing gates**: free seller entry; verify real owner/business identity and acceptance of current terms before public publishing. Do not require a physical shop or physical-store licence by default for home businesses; apply category-specific legal checks where relevant.
5. **Product catalogue guardrails**: current product decision is 50 products as standard initial capacity, with reviewed path up to 100; larger catalogues require separate approval. Earlier 3-product and 20-product limits are stale for this decision and must not silently override it. Keep image-count, per-file size, compression, storage and bandwidth limits separate.
6. **Inventory correctness**: finish verification of stock history with actor/time/reason, atomic order-intent handling and safe behaviour under simultaneous requests. Zero quantity makes the public product unavailable.
7. **Sale reporting and buyer confirmation**: seller reports product, quantity, gross sale amount and sale time; buyer can optionally confirm. Match records and route discrepancies for review. Clicks, views, inventory reductions and unconfirmed order intents are not proof of a completed sale.
8. **Commission ledger view**: show exact sale record, commission basis/rate/version, amount due, deadline and dispute path. Keep RINOVYX commission receivable distinct from buyer-to-seller purchase amount.
9. **24-hour commission obligation and suspension**: calculate deadline from authoritative immutable platform sale-record timestamp defined in seller terms. Confirm payment to RINOVYX separately. If overdue, apply approved public-storefront suspension only after deadline and required notice/record checks; preserve private-panel access and all data. Provide documented good-faith dispute review.
10. **Seller contact and privacy controls**: show only contact details seller elects to publish/share. If buyer shares private contact in an order intent, obtain clear consent, encrypt and scope access. Never expose another buyer's information.
11. **Rina V1 boundary**: verified-data product copy, title/description suggestions and share-ready text/link. No invented claims, stock, discounts or product attributes. Image enhancement remains deferred unless already safe, reliable and affordable.
12. **Official logo wiring**: audited repository tree contains official logo standard document but no matching approved logo image asset; `public/demo-icon.svg` is a demo asset and must not be substituted. Keep logo slot neutral until approved asset is added through agreed process.
13. **Persian UI acceptance**: remove English language switching and English fallback from V1 screens. Preserve RTL, mobile-first layout, approved fonts, balanced colours and friendly microcopy. Technical additions must not turn seller panel into a dense admin console.
14. **Legal, consent and policy clarity**: state seller responsibility for price, product accuracy, availability, quality, payment collection, delivery, cancellation and refunds. Explain RINOVYX's marketplace role and commission terms without implying platform handles buyer funds or guarantees transactions.
15. **Tests and release evidence**: unit/API/database tests for tenant isolation, product visibility, stock concurrency, order-intent idempotency, consent/privacy, commission calculations, sale discrepancy handling, suspension and recovery. CI must pass on final PR head. This audit does not authorize production migrations, merge or deployment.

## 3. V1 exclusions — retain for future versions

These items are **not deleted**. Keep code, schema, migrations, docs and historical records unless a separately approved technical migration is later required. Do not expose them as active V1 promises.

| Capability | V1 treatment | Future home |
|---|---|---|
| Platform-mediated checkout, payment collection, wallet, escrow, holding buyer funds or paying sellers | Remove from V1 customer journey; retain historical implementation and contracts | Later version after legal, provider, security and reconciliation approval |
| Automated buyer payment verification, receipt adjudication, refunds or chargebacks handled by RINOVYX | Not active under direct settlement; retain evidence/audit foundations | Later version if business model changes |
| Delivery/shipping orchestration and platform-managed fulfilment | Seller remains responsible; retain lifecycle foundations | Later logistics integration |
| Full referral rewards, customer/seller reward ledger and automated payouts | Not V1; retain referral/conversion foundations | Later growth release |
| Advanced fraud detection and automated fraud adjudication | Keep basic abuse/security controls; no full automated decisioning | Later risk platform |
| Automated Instagram/social publishing and outbound promotional messages | Not V1; retain marketing integrations/contracts | Later marketing release |
| Paid AI APIs, advanced image editing/enhancement, multiple AI agents | Not V1; retain provider abstraction and agent foundations | Later Rina/AI tiers |
| Full SEO engine, public-web indexing, advanced search ranking and large public directory | Not V1; keep basic marketplace search/categories | Later discovery release |
| Multi-language UI and language switcher | Persian only in V1; do not delete translation foundations | Reintroduce after platform stability |
| Paid subscriptions, premium seller plans, paid placement and advanced analytics | No paid plan prerequisite for V1; retain entitlement/billing code and policies | Later monetization release |
| Multi-currency and international settlement | Iran-only, IRR V1; retain safe currency abstraction | V3 or later, subject to new approval |
| Seller team invitations and advanced team governance | Do not surface incomplete seller workflows | Later team release |
| Advanced CRM, lead automation and extensive follow-up workflows | Keep only pilot essentials; retain existing CRM modules | Later seller productivity release |
| Full customer-to-sale attribution from a view/click | Never claim click proves sale; retain analytics/provenance foundations | Improve evidence-based attribution later |

## 4. Remove from V1 interface only — do not delete

- English language switcher and English fallback controls.
- Any payment, wallet, escrow, checkout, seller payout or refund wording implying RINOVYX handles buyer funds.
- Demo product/store cards after real catalogue wiring is ready; demo assets/fixtures remain for development and must be labelled.
- Incomplete subscription, team-invitation, advanced CRM, automated publishing and advanced AI actions.
- Seller navigation items without a working V1 action.

## 5. Conflicts to resolve before V1 acceptance

1. Older scope docs describe 3 active products and a 20-product private-pilot allowance. Newer decision is 50 standard / up to 100 after review. Update or explicitly supersede stale references before launch.
2. Older V1 contracts describe mediated checkout, buyer receipt upload, independent payment review and seller settlement. Current decision is direct buyer-to-seller payment and seller fulfilment. Treat migration 079 and direct-settlement policy as current boundary; do not accidentally re-enable retired buyer-payment review flows.
3. The 24-hour obligation is a payment owed by seller to RINOVYX, not buyer purchase settlement and not seller payout. UI, ledger names, due-time calculation and suspension must reflect this.
4. A sale intent/order request is not automatically a completed sale. Define seller sale-reporting event and evidence before commission assessment. Buyer confirmation is corroborating evidence, not an automatic substitute for seller report or documented review.
5. PR #333 currently contains a static visual shell and demo placeholders, not a live catalogue or end-to-end marketplace. Keep draft until real data, approved logo asset, acceptance tests and integration boundaries are ready.

## 6. Safe implementation sequence

1. Reconcile stale V1 contracts and establish current direct-settlement / free-and-commission-only product boundary.
2. Map existing routes, services, migrations and tests to acceptance list; reuse foundations and do not create parallel order, inventory, attribution or commission tables.
3. Wire real approved products and stores into public marketplace and add store/product detail pages.
4. Finish inventory and sale-reporting correctness with audit history and buyer confirmation.
5. Finish commission statement, payment-to-platform evidence, dispute and suspension flows with explicit 24-hour semantics.
6. Complete Persian-only visual/accessibility checks, official logo wiring, privacy review and end-to-end tests.
7. Request human review. Merge and deploy only after separate explicit authorization.

## Non-destructive guarantee

This audit changes no runtime feature and deletes no code, migration, database object, seller/customer/product/order/financial record or historical policy. Deferred features remain in the repository for future versions. Any later retirement requires a separate reviewed forward-only migration and backup/recovery plan.


## 7. Implementation verification addendum — 2026-12-19

A follow-up source review confirmed the following details beyond the initial scope inventory:

- **Product capacity is already implemented correctly at the API boundary** in `src/subscriptions/product-capacity.ts`: 50 active products by default and 100 only for tenant IDs in the server-side pilot allowlist, capped at ten stores. Product creation and restoration both enforce the same limit while locking the tenant row. Do not add a second capacity system. The remaining work is seller-facing explanation and an approved review process for raising capacity.
- **Per-store public storefront is already implemented** in `src/api/rinovyx-public-storefront-router.ts`. It resolves a published storefront from the trusted Host header, returns published product snapshots, serves product images only while publication remains valid, and supports direct-settlement order intents with contact-sharing consent. Reuse this implementation; do not create another store page or order-intent API.
- **Legacy buyer receipt submission and buyer receipt-confirmation routes are already rejected** by the public storefront router under the direct-settlement V1 boundary. Keep their code and historical contracts; the V1 routes fail closed without deleting them.
- **Inventory reservation and release already use tenant-scoped transactions and row locks**, record inventory events, and restore reserved quantities on eligible cancellation. This is a substantial existing foundation, not a reason to create parallel inventory tables. Still verify the complete seller manual-adjustment history and the exact lifecycle event that qualifies as a completed sale.
- **The marketplace home remains a static shell**. It is not yet wired to a public cross-store catalogue API. The existing public API resolves one storefront by its own domain/slug; it is not a general marketplace discovery feed. The homepage demo cards remain explicitly labelled as design samples.
- **The official logo asset is not present at the inspected public paths**. Do not substitute the demo icon or fabricate a new logo. Keep the logo asset integration open until the approved source image can be added to the repository.

### Immediate implementation status

- Completed in this pass: corrected the public Rina copy so V1 promises only product title/description and share-ready marketing text; advanced photo editing is clearly deferred. Added an API-page regression assertion for this V1 boundary.
- Verified existing: 50/100 capacity guard, published per-store rendering, product image delivery safeguards, direct-settlement order-intent flow, inventory reservation/release, and legacy receipt-flow rejection.
- Still required before V1 acceptance: general marketplace catalogue discovery and filtering, stable product detail routes, official logo asset integration, seller sale-reporting and buyer corroboration aligned to the direct-settlement model, commission receivable/24-hour obligation UI, and suspension/dispute acceptance tests.
- No database migration was run. No existing feature, migration, table, or record was deleted or disabled. No merge or deployment was performed.


### CI finding and correction — 2026-12-19

The first CI run on the prior head exposed three stale seller-panel asset tests that still requested the seller dashboard at `/`. Since the intentional V1 routing change moved the public marketplace to `/` and preserved the seller dashboard at `/seller`, those tests were asserting the pre-marketplace route contract. Updated all three dashboard-specific test requests to `/seller`; marketplace root coverage remains in `test/api/app.test.ts`. This is a test-contract correction, not a product behavior rollback.

The prior CI run also reported:
- PostgreSQL RLS integration: passed.
- Historical migration upgrade: passed.
- Dependency security audit: passed.
- Ubuntu Node 22 full unit/API suite: failed only in the three stale seller-panel route assertions identified above (182 test files passed, 1 failed; 1,557 tests passed, 3 failed).
- Other platform jobs were still in progress or had skipped downstream steps due to the Ubuntu failure.

A fresh CI result for the corrected commit has not yet been observed. Do not mark the PR green until CI runs against the latest head and completes.


## 8. Engineering reconciliation pass — 2026-12-19

### Verified and corrected in the current feature branch

- Buyer-assistant product results now use the same large, centered, vertical product presentation as the main marketplace feed. The result card includes the available product image, name, full available description, store, category, price, and a link to the seller storefront. Image failures degrade to a visible fallback.
- Marketplace catalogue searches now abort an older in-flight request when a newer search/filter request begins. This prevents a slow response for an earlier query from replacing results for the shopper's latest query. The visible result count now uses the number of items actually returned in the current page.
- The assistant contract was corrected so it no longer says the buyer assistant is unimplemented. The implementation exists, while browser-level acceptance and provider-enabled runtime verification remain outstanding.
- The storefront URL pattern in the UI uses seller subdomains. The host resolver explicitly supports a single validated store label under the configured base domain; production DNS, TLS, and configured-domain acceptance still need deployment verification.

### Integration and CI status

- PR #333 and PR #334 are both open draft pull requests against the same scope-hardening base. Their branches have diverged; comparing PR #333's head with PR #334's head reports 42 commits ahead and 14 behind. Do not merge both independently or assume one is a clean fast-forward of the other. Select and reconcile a single integration path after reviewing the full diff and commit lineage.
- PR #333's inspected head had a failed CI run in the Node 22 Ubuntu and Windows full unit/API jobs. PostgreSQL RLS integration, historical migration upgrade, dependency audit, Keycloak interoperability, and the Node 24 verification jobs passed on that run. The failure is recorded separately from PR #334's result.
- PR #334's commit `24c1911` had a successful CI run. Subsequent marketplace UI and documentation corrections created a new head `ed0a44a`; CI run 50524183112 was queued at the time of this audit update. Do not mark the latest head green until that run completes successfully.

### Still open before V1 acceptance

- Add the exact approved official RINOVYX logo image to the public site and seller panel. The approved source image is not present among the inspected repository assets; do not substitute the demo icon or invent a replacement.
- Complete browser-level acceptance on mobile and desktop for the marketplace, large-product feed, buyer assistant, seller assistant, seller storefront, and error/empty states.
- Verify the configured base domain, wildcard DNS, TLS certificates, and published seller subdomain URLs in the actual deployment environment.
- Complete seller sale reporting and buyer corroboration/mismatch handling under direct settlement; do not infer completed sales from clicks, order intents, or inventory changes.
- Complete the seller-facing commission receivable ledger, immutable due-time semantics, payment evidence, dispute path, and 24-hour notice/suspension acceptance tests. The category commission schedule is already founder-approved in immutable policy V3 (`pilot-2026-12-v3`) and migration 077 carries it forward. Remaining work is end-to-end seller sale-reporting, reconciliation and acceptance testing—not inventing new rates.
- Verify seller manual stock-adjustment history and sale-linked inventory changes, including concurrency, correction, cancellation, and return cases.
- Verify the seller-assistant access policy for sellers who may have store-management permissions but lack marketing-management permissions. Current UI and conversation usage authorization reuse `canManageMarketing` / `marketing.manage`; this is a product-permission decision to resolve before broad seller rollout.
- The seller assistant currently has read-only store/catalogue tools and gives guidance; it does not yet execute seller changes through confirmation-gated write commands. Do not describe those write actions as implemented.
- The AI provider remains loopback-only and opt-in under the zero-AI-spend policy. No external provider, API key, paid inference, or production AI activation has been enabled.

### Safety boundary

No PR was merged, no production deployment or database migration was run, no external AI provider was activated, and no existing feature, migration, table, or user/business record was deleted.


## Reconciliation update — 2026-12-19

This addendum supersedes earlier status statements above where implementation has since advanced. Historical notes are retained for traceability.

### Verified changes in the current assistant branch

- The approved official RINOVYX logo asset is now committed at `public/assets/rinovyx-official-logo.webp` and referenced by both the seller entry page and public marketplace header. This supersedes the earlier statement that the approved image was absent.
- The public marketplace catalogue is no longer a static placeholder: migration 105, a bounded public catalogue read function, API routing, published-product image proxy, category filtering and pagination are present in the current branch. SQL boundary, runtime grant and invalid-page-size checks are included in CI.
- Canonical product detail routing is now present on seller storefront subdomains. The detail route returns only the selected published product and has regression coverage.
- The seller assistant conversation path now selects `marketing.read` for seller guidance; marketing content-management operations remain separately guarded by `marketing.manage`. Seller-mode tools are read-only. This supersedes the earlier statement that the seller assistant still reused `marketing.manage` for all access. A viewer-versus-marketing API permission regression test has now been added; it remains unverified until a fresh CI run completes.
- The approved marketplace descriptor is now used in the marketplace metadata and footer: «بازارچه آنلاین برای کسب‌وکارهای کوچک و خانگی».
- The storefront order-intent disclosure has been expanded to state buyer-paid delivery, payment directly to the seller at handover, optional in-person collection where offered, pre-dispatch agreement on terms, and the possibility of return-delivery costs where disclosed and accepted. RINOVYX does not receive buyer funds.

### Integration and CI status

- PR #333 and PR #334 remain separate draft pull requests against the same scope-hardening base. They are still divergent; do not merge either independently. The marketplace branch has 14 commits not in the assistant branch, while the assistant branch has 49 commits not in the marketplace branch at the time of comparison.
- The assistant branch's CI run for commit `dbea56ee5d0acadf7b031a6e87afbb957c613591` completed successfully. Subsequent commits that brought over the canonical storefront detail route, current storefront tests and approved marketplace descriptor require a fresh CI result before acceptance.
- The marketplace branch's earlier CI run failed two storefront assertions that no longer matched the current detail-page markup and order-disclosure copy. Those assertions were updated on the branch; a fresh CI result for the updated head is still required.
- No production merge, deployment, production migration, external AI provider activation or paid inference has been performed.

### Remaining V1 acceptance blockers

1. Reconcile both branches without losing either the live marketplace catalogue and storefront improvements or the buyer-assistant UI, request-cancellation behaviour, seller assistant and official brand assets.
2. Obtain a clean CI run on the final integrated head.
3. Complete the explicit seller sale-reporting UX and buyer-corroboration decision, mismatch handling, and end-to-end commission receivable/payment/dispute acceptance. V3 category rates and gross-before-discount basis are already versioned; the 24-hour finance deadline is a manual review trigger in V0.1/V1, not automatic storefront suspension.
4. Reconcile the final storefront order form and policy so the accepted delivery/payment arrangements are consistent across all buyer and seller screens.
5. Complete browser acceptance on mobile and desktop, domain/wildcard DNS/TLS checks, security/privacy review and operational cost checks.
6. Keep external AI inference opt-in and zero-spend until a provider is separately selected and approved.



### Commission policy correction — 2026-12-19

The earlier statement that the commission percentage schedule remained a founder decision is stale. The repository contains the reviewed 13-category schedule and founder-approved immutable policy V3 in `docs/RINOVYX-COMMISSION-RATE-REVIEW-2026-12-12.md` and migration 077 (`pilot-2026-12-v3`). V3 carries the reviewed category rates forward, uses the gross-before-store-discount basis, and excludes separately charged shipping and tax. Historical V1/V2 acceptances and assessments remain unchanged.

The 24-hour finance deadline is not an automatic suspension trigger in the V1 pilot. V0.1/V1 uses a manual, read-only review trigger; automatic storefront suspension is not enabled. The policy now explicitly scopes the current public order-intent form as one delivery-request flow (required address, buyer-paid delivery, payment at handover); pickup or other lawful payment arrangements are outside this form and must be agreed directly where the seller offers them. This resolves the policy ambiguity without claiming that every payment method is supported by the form.

The current order and commission APIs provide important foundations: storefront order intent, seller confirmation/fulfilment, immutable financial snapshots and category/rate evidence, seller-reported direct-payment attestation, and commission assessment. A separate, explicit seller sale-reporting and buyer-corroboration experience is not yet proven end-to-end; do not equate order intent, fulfilment, inventory reduction or a seller payment attestation with independent verification of buyer payment.



### Seller payment-report workflow — 2026-12-19

The seller panel now exposes the existing immutable direct-payment attestation API for fulfilled storefront orders. It is permission-gated, requires explicit confirmation, uses a stable idempotency key, and reads back an order-scoped boolean so the action is not offered again after a receipt has been recorded. The UI explicitly says this is the seller's own report and not independent bank verification. The API, read model, seller panel and regression tests were updated together; the current head's CI run must pass before this is accepted.

Buyer purchase confirmation is not implemented in the direct-settlement order-intent flow. Migration 079 explicitly does not issue buyer receipt/access tokens. Recommendation: do not build an insecure order-ID-only endpoint; defer tokenized buyer confirmation from the 10-store pilot unless the founder decides it is a launch requirement. If required, design token issuance, secure delivery, revocation, buyer authorization and append-only confirmation as a separate reviewed slice.



### Trusted referral link and buyer-contact gate — 2026-12-19

The seller panel already supports creation of a trusted `store` growth link on the `seller_social` channel. The seller onboarding copy and checklist now direct sellers to share this tracked link, while labeling the plain storefront address separately. The tracked URL carries `rvx_ref`; the storefront obtains a short-lived single-use proof independently of analytics consent, and migration 084 consumes it atomically with order creation.

Migration 083 continues to gate buyer contact disclosure by immutable seller-owned acquisition provenance. The pilot decision is now implemented as a stricter direct-order rule: only a valid, active, single-use `seller_social` tracked link can issue the proof required to submit a direct seller order request. The public storefront remains browseable without the link, but the order form is hidden and the API rejects missing/malformed proof. Migration 101 restricts proof issuance to `seller_social` and makes the order trigger fail closed for missing, expired, disabled, consumed or wrong-channel proof. Proof consumption and acquisition snapshotting occur atomically in the order transaction.

This closes the previous direct-contact gap for the chosen pilot path. A separate mediated communication path for marketplace-origin buyers remains deliberately out of V1; those buyers must request the seller's tracked link if they want to submit a direct order request. Regression coverage was added for UI visibility, API denial and database migration invariants. CI and a real PostgreSQL migration/integration run remain required before accepting this as release-ready.

