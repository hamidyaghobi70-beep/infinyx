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

The relevant open draft pull requests are separate, stacked workstreams:

- PR #163: seller workflows and isolated finance console; based on the security foundation.
- PRs #164-#165: suspension/growth-guard work. This workstream conflicts with the approved operating rule and is excluded from product integration.
- PRs #169-#171: buyer/seller help, contextual guidance and free-tier product capacity.
- PR #172: product-image and AI photo-studio design documentation.
- PR #173: product taxonomy, commission policy and buyer payment controls.
- PR #174: seller payment destination and independent finance review.
- PR #175: private media uploads and buyer receipt review.
- PR #177: hybrid subscription and commission foundation.
- PR #178: isolated multilingual private demo panel.
- PR #179-#180: payment gateway/subscription verification adapters; not part of the initial private integration.
- PR #182: growth and intelligence suite, currently based on PR #178.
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
- Current approved subscription bands and category commission rules are product requirements, not inferred defaults.

## 4. Integration sequence

### Slice A — product contract and source mapping
- Map each desired capability to its source PR, exact files, API route, persistence dependencies and tests.
- Identify duplicate/overlapping implementations and incompatible assumptions.
- Maintain one canonical route and data contract per capability.
- Record every excluded or deferred feature explicitly.

### Slice B — seller and buyer core
- Seller onboarding/store profile, product lifecycle and product capacity.
- Product taxonomy and localized presentation.
- Buyer discovery, purchase/sales opportunities and privacy-safe lead conversion.
- Order lifecycle and buyer-facing policy disclosures.
- Use only existing, verified API and persistence contracts; no mock data in production paths.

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

## 6. First implementation task

Create a source-to-capability map for PR #163 and PRs #169-#175, #177-#178 and #182 against this clean baseline. Select only compatible, tested application changes. Rebuild any needed migration sequence in a unique, reviewed order; do not transplant colliding migration prefixes. Start with the seller/product/customer/order vertical slice and its API tests, then attach the panel.

## 7. Completion definition

The private V0.1 integration is complete only when one branch contains a coherent, testable application and panel; required tests pass; no forbidden automatic suspension path exists; no unsafe upload path is enabled; finance remains fail-closed; and Android is built from that exact verified integration commit. This does not imply production readiness or authorize deployment.
