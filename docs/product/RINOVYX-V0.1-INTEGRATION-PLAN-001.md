# RINOVYX V0.1 Product Integration Plan 001

- Status: ACTIVE WORKING PLAN
- Target: private, non-production V0.1 integration
- Integration branch: `integration/rinovyx-v0.1-product-unification-clean-20261211`
- Baseline commit: `f649017880e517f660295b05a7c480d92958496c`
- Main branch: unchanged
- Production database, deployment, payments and public release: out of scope

## 1. Objective

Build one coherent RINOVYX V0.1 product from the existing seller, buyer, commerce, finance, marketing and panel work. Do not produce another disconnected demo shell. The Android client is downstream of the unified web/API product and must consume the same product behavior.

## 2. Source inventory observed on 2026-12-11

The clean baseline already contains a substantial, API-connected seller product: authenticated workspace selection, dashboard, store profile, product lifecycle, customers/opportunities, follow-ups, manual orders, seller payment instructions, campaign management, local marketing plans, sales-reply drafts and commission/finance boundaries. The panel in `public/index.html` calls these authenticated APIs; it is not the local-data demo from PR #178.

Relevant draft pull requests remain separate workstreams, not a merge queue:

- PR #163: an alternate seller-workflow source line. Its route files substantially overlap code already in the clean baseline; its migration 030 identity conflicts with the baseline's daily-settlement migration 030.
- PRs #164-#165: suspension/growth-guard work. Excluded because automatic merchant suspension is not an approved runtime behavior.
- PRs #169-#171: help, contextual guidance and product capacity. The baseline already contains the help page and migration 042 capacity guard.
- PR #172: product-image and AI photo-studio design documentation.
- PR #173: product taxonomy and commission policy. Migrations 043-045 are already present in the baseline.
- PR #174: buyer checkout and independent finance. The baseline has checkout/payment schema and buyer status capability, but public checkout creation is not complete.
- PR #175: media uploads and buyer receipt review. Migrations 048-050 are present, but uploads remain fail-closed.
- PR #177: hybrid subscription and commission foundation.
- PR #178: isolated multilingual private demo panel. Do not replace the API-connected seller panel with its local/demo-only behavior.
- PRs #179-#180: payment gateway/subscription verification adapters; live payment remains out of scope.
- PR #182: growth and intelligence suite based on PR #178; not needed until its UI is reconciled with canonical authenticated APIs.
- PR #183: migration reconciliation and PostgreSQL gate documentation.

These PRs are not a single linear, merge-ready chain. Their base branches differ; do not merge them blindly or assume a PR head contains every other PR.

## 3. Founder-approved product constraints

- No automatic merchant suspension. Do not import PR #164/#165 behavior, schedulers, workers, or automatic suspension migrations.
- Daily 24-hour settlement policy remains a business rule requiring independent finance review; it does not authorize automatic suspension.
- Commission rates must use the currently approved category schedule. No provisional default percentage.
- Store discounts do not reduce the platform commission basis.
- Unknown financial components must not be estimated or silently treated as zero. Incomplete evidence must not produce a COMPLETE financial snapshot.
- Buyer receipt evidence is required before an order is eligible for registration/commission.
- Buyer and seller identity/privacy boundaries must be preserved; seller must not receive buyer direct-contact details.
- Uploads remain fail-closed until the independent scanner/verifier and attestation trust boundary is complete.
- No production DDL, live payment, payout, deployment, or public release in this workstream.
- AI usage must be bounded and optional; prefer deterministic flows and prepared responses before paid model calls.
- Facebook is supported for local draft planning and opportunity attribution only; Meta account connection, automatic publishing, messaging and paid ads remain disabled until separately authorized.
- Current approved subscription bands and category commission rules are product requirements, not inferred defaults.

## 4. Integration sequence

### Slice A — product contract and source mapping
- Map the clean baseline's existing capabilities to their canonical routes, migrations and tests.
- Compare draft PRs only to identify missing behavior; do not transplant duplicate files.
- Identify incompatible migration identities and policy assumptions.
- Maintain one canonical route and data contract per capability.

### Slice B — seller and buyer core
- Preserve and test the existing authenticated seller/store/product/customer/follow-up/order APIs.
- Keep product capacity at the approved free-tier limit of 3 active products.
- Keep campaign attribution and the deterministic marketing/sales assistants on tenant-scoped APIs.
- Remove any runtime suspension gates that conflict with the current Founder rule.
- Complete buyer discovery/checkout only against a reviewed privacy-safe contract; no mock data in production paths.

### Slice C — finance correctness
- Versioned category commission rules and approved commission basis.
- Buyer payment evidence and independent platform review.
- Seller settlement destination and independent settlement verification.
- Enforce fail-closed behavior for missing evidence or unknown financial components.
- Keep payment gateway execution and real money movement disabled.

### Slice D — media trust boundary
- Keep image and receipt transitions unavailable unless scanner/verifier attestation is independently verified.
- Validate quarantine, content digest, MIME, size, tenant binding and immutable evidence.
- No upload activation as part of this plan.

### Slice E — unified panel and growth tools
- Bring the multilingual panel and growth suite onto the canonical APIs.
- Replace local/demo data with authenticated API data.
- Keep AI assistant optional, budget-bounded and disabled by default.
- Preserve Persian, English and Arabic UI.

### Slice F — Android client
- Connect Android to the same authenticated private-staging API and panel assets.
- Resolve package identity and signing strategy without uninstalling or overwriting an existing app unexpectedly.
- Build only after the web/API integration passes tests.
- Verify package ID, version, signing certificate, install/upgrade path and core workflows on a device before delivery.

## 5. Hard gates

1. No PR is merged merely because it is next in numeric order.
2. No branch containing automatic suspension is used as an integration base.
3. Migration files are not copied until the complete migration inventory and numeric-prefix uniqueness are reconciled.
4. Any migration change requires disposable PostgreSQL validation and an explicit review of forward/down behavior.
5. The current media fail-closed boundary remains in force.
6. No deployment, production database operation, payment, payout, public release or irreversible action is authorized by this plan.
7. Founder approval is required for merge, release, deployment, live service connection and financial operation.

## 6. Current implementation focus

The source map is complete. The first code slice aligns the existing customer-attribution and campaign APIs with the no-automatic-suspension rule, aligns the seller panel/help center with the approved product capacity and prices, and removes the upload affordance while scanner attestation remains incomplete. Next work continues from the existing authenticated seller panel and API contracts. Buyer checkout creation, receipt submission and scanner-verifier integration remain separate gated work; no migration is copied or executed as part of this slice.

## 7. Completion definition

The private V0.1 integration is complete only when one branch contains a coherent, testable application and panel; required tests pass; no forbidden automatic suspension path exists; no unsafe upload path is enabled; finance remains fail-closed; and Android is built from that exact verified integration commit. This does not imply production readiness or authorize deployment.
