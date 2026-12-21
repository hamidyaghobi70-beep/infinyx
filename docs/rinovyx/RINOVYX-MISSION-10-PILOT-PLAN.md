# RINOVYX MISSION 10 — 10-Store Pilot Execution Plan

Status: Active
Authorization: GitHub Issue #213 — founder standing authorization for RINOVYX V1 technical execution
Execution branch: `work/rinovyx-10-store-pilot-20261217`
Product scope: RINOVYX V1 / 10 real small and home-based businesses

## Mission outcome

Launch a controlled pilot with 10 real small, home-based, and online sellers. Each seller must be able to create and publish a storefront, add products, share its public link, receive a real purchase request, and manage the resulting order through the seller workspace. Validate the real operational loop before expanding scope.

The pilot is commission-led. Seller onboarding and the basic seller panel remain free. No paid acquisition is required for the initial pilot.

## Product boundaries

Included:
- Seller onboarding and tenant-isolated workspace.
- Seller profile and storefront configuration.
- Product creation, editing, archiving, and private product-image handling.
- Storefront publication and public product catalog.
- Shareable storefront URL and seller invitation/acquisition path.
- Public purchase-request submission and seller-side order handling.
- Privacy-safe buyer contact and delivery-address handling.
- One shared AI engine with **Rina as the only active, seller-facing AI persona in V1**, focused on practical product/store marketing.
- Essential operational visibility for the pilot.

Excluded from V1:
- Activating Hamid or Hana as seller-facing assistants; their capabilities are deferred to later versions.
- Activating Hanieh as a parallel marketing agent; retain its identity/legacy compatibility for a future, separately scoped role.
- Automated social posting or unsolicited promotional messaging.
- Public marketplace-wide search/SEO program.
- Complex customer/seller referral commissions and automated payouts.
- Definitive view-to-purchase attribution claims.
- Multiple parallel marketing agents or separately provisioned AI engines.
- Paid advertising and nonessential paid AI services.

## Repository facts verified at mission start

The current execution branch contains:
- Authenticated seller routes in `src/api/rinovyx-store-router.ts` for store profile, products, storefront configuration, publish and unpublish.
- Public storefront routes in `src/api/rinovyx-public-storefront-router.ts` for storefront lookup, purchase requests and related public flows.
- Authenticated API composition in `src/api/rinovyx-authenticated-router.ts`.
- Public and authenticated router mount points in `src/api/app.ts`.
- Host/subdomain slug validation in `src/core/rinovyx-storefront-host.ts`.

These facts establish that substantial implementation already exists. They do not establish that the full end-to-end seller journey is complete or production-ready.

## Execution sequence and acceptance gates

### Gate 1 — Core readiness for 10 tenants
- Verify tenant isolation and PostgreSQL RLS for seller, product, storefront, customer and order data.
- Verify authorization boundaries and private image/contact storage.
- Verify bounded API behavior, safe migrations, backup/recovery assumptions and graceful shutdown.
- Fix only defects that block the 10-store pilot. Do not pursue speculative Core completeness.
- Acceptance: automated tests demonstrate that one seller cannot read or mutate another seller's data; core integration/security suites pass.

### Gate 2 — Seller-to-storefront journey
- Trace the actual UI and API flow from seller registration/login to workspace.
- Verify create/edit/publish/unpublish storefront and product CRUD.
- Verify public storefront URL resolution, published-only visibility and mobile rendering.
- Verify image upload, retrieval authorization, size/type limits and failure handling.
- Acceptance: a clean test seller can publish a store and a second, unauthenticated browser can view only its published catalog.

### Gate 3 — Purchase request and seller operations
- Verify public order-intent validation, rate limits, idempotency/duplicate handling and tenant binding.
- Verify buyer contact/address consent and encryption boundaries.
- Verify the seller can see, process and update the order through the panel.
- Verify commission snapshots and financial state are consistent with the V1 direct-settlement model; do not claim RINOVYX processed buyer funds when it did not.
- Acceptance: a test buyer submits a request; only the correct seller can view/manage it; audit and financial records remain consistent.

### Gate 4 — Rina: V1 marketing assistant
- Rina is the only active seller-facing AI persona in V1 and is backed by the shared central intelligence engine.
- Provide practical product/store promotion support within configured quotas and cost controls.
- Keep Hamid and Hana deferred to later versions; retain Hanieh without enabling a parallel V1 marketing agent.
- Keep persona boundaries and tenant-scoped memory/data isolation explicit so later personas can be added without rewriting Rina.
- Acceptance: seller can request useful marketing work for a product and receive a bounded, relevant output without cross-tenant memory leakage; no other persona is exposed as an active V1 assistant.

### Gate 5 — Pilot operations
- Prepare a concise seller onboarding guide and support/escalation process.
- Recruit 10 eligible small/home-based/online sellers.
- Run a controlled test order with each seller before public promotion.
- Track activation, published products, purchase requests, response time, fulfilled orders, complaints/refunds and commission collection.
- Acceptance: all 10 sellers have completed onboarding and storefront publication; the real order workflow has been exercised and critical defects are resolved.

## Engineering rules

- Work only in `hamidyaghobi70-beep/infinyx`.
- Keep changes on the execution branch and use focused commits/PRs.
- Do not merge, release or deploy without founder approval.
- Do not add unapproved hosting providers, edge runtimes, configuration or dependencies.
- Do not add V1 scope without a clear pilot-blocking reason.
- Prefer reusing and completing existing modules over parallel implementations.
- Never mark a gate complete based on code presence alone; require tests and an end-to-end verification.

## Immediate next action

Complete a route/UI/test trace for the seller-to-storefront journey and identify the first concrete blocker. Fix that blocker on this branch, add regression coverage, then proceed through the acceptance gates in order.
