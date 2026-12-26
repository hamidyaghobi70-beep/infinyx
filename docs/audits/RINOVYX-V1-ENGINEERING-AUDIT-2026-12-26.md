# RINOVYX V1 — Engineering Audit Snapshot

**Review date:** 2026-12-26  
**Repository:** `hamidyaghobi70-beep/infinyx`  
**Audit branch:** `engineering/rinovyx-v1-engineering-audit-20261226`  
**Base branch:** `integration/rinovyx-v1-staged-finance-20261222`  
**Base commit:** `89efb36ef262046fc88bb50c3a1137cef6992663`  
**Status:** Initial source inspection and CI branch-trigger correction; no production, Neon, Render, merge, or deployment action.

## 1. Verified repository state

- The engineering branch was created from the exact integration candidate commit above.
- The recursive Git tree contains 1,056 entries and is not truncated.
- The branch contains migrations numbered through `200_rinovyx_remove_retired_delivery_deadline_status_fields.cjs`. The current branch tree, not older operational snapshots, is the source for this count.
- The repository contains 12 GitHub Actions workflow files, including general CI and RINOVYX browser E2E.
- PR #365 remains the broad V1 finance/deposit integration candidate and is open, draft, and not merged at the time of this audit. PRs #369 and #371 remain separate security/identity and deposit/refund hardening workstreams. PR #377 is a separate design/UI workstream and is out of scope for this engineering branch.
- The integration branch includes substantial existing code and tests. File presence is not acceptance evidence; each workflow and end-to-end business journey must be verified against the exact head SHA.

## 2. CI branch coverage correction

The original `.github/workflows/ci.yml` and `.github/workflows/rinovyx-browser-e2e.yml` push filters did not include the new `engineering/**` branch namespace. This would leave the independent engineering branch without the expected automatic verification.

Both workflow files were updated on this branch only to include `engineering/**` under `push.branches`. Their pull-request target filters were not broadened. GitHub accepted both commits:

- CI workflow update: `5470f762a42287f930004d272039add3d64ef816`
- Browser E2E workflow update: `59cbd705dcf145df23f93cbd7eb724e42d641d5e`

For the second commit, GitHub reported:
- CI run `51955038315`: queued at the time of inspection.
- RINOVYX Browser E2E run `51955038314`: in progress at the time of inspection.

These runs must be refreshed and assessed against the latest branch head. They are not yet recorded as passing.

## 3. Application composition and module map

### API composition

- `src/api/rinovyx-app.ts`: composes the RINOVYX API, public storefront, public buyer order-case and review endpoints, optional external agentic API, and authenticated application factory.
- `src/api/authenticated-app.ts`: composes the OIDC security BFF, PostgreSQL-backed web sessions, CSRF/session authentication, persistent rate limiting, and authenticated router mount.
- `src/api/app.ts`: Express host, security headers, rate limiting, public/authenticated route mounts and legacy private-demo routes. This file contains presentation markup for the private demo login; do not modify it as part of this engineering audit unless an independently evidenced security/runtime defect requires a narrowly scoped change.
- `src/api/rinovyx-authenticated-router.ts`: authenticated route composition for tenant/workspace, seller store and inventory, orders and fulfillment, customers/follow-ups, buyer wallet/engagement, reviews/cases, marketing/RINA, commission/terms, and platform operations.
- `src/api/rinovyx-public-storefront-router.ts`: public marketplace/storefront projections, public order intent and related bounded public workflows.
- `src/api/rinovyx-order-router.ts`: authenticated order lifecycle routes and Core capability ports.
- `src/api/rinovyx-buyer-wallet-router.ts`: buyer wallet and order-claim boundary. Its source explicitly keeps checkout reservation, cash declaration, and capture flags disabled pending the complete tested financial slice.
- `src/api/rinovyx-marketing-agent-router.ts`: tenant-authorized marketing agent and RINA conversation/catalog/lead operations, with durable AI usage reservation and settlement controls.

### Core and persistence

- `src/core`: domain capabilities, policy, configuration, OIDC verification, order/commission/wallet/RINA and worker logic.
- `src/persistence`: PostgreSQL pool, tenant transaction adapters and durable RINA stores.
- `migrations/`: forward-only PostgreSQL schema/security/ledger changes; migration 200 is present on this branch.
- `test/`: unit, API, security, database integration, process lifecycle and browser E2E coverage.

## 4. Product-scope boundaries to preserve

- V1 includes the marketing assistant RINA. The authenticated router mounts the marketing agent router with the RINA conversation capability.
- Buyer and seller conversational assistants are not mounted by the current authenticated router composition. Keep them out of V1; they belong to the V2 scope unless a newer approved product decision supersedes this.
- The buyer wallet currently exposes bounded buyer-facing functionality, but fee-checkout reservation, cash-remainder declaration and capture remain explicitly disabled in `src/api/rinovyx-buyer-wallet-router.ts`. Do not switch these flags on without the complete refund, accounting, capture, seller-acceptance and acceptance-test review.
- Seller delivery logistics remain a direct seller-buyer agreement. Do not reintroduce platform-managed delivery deadlines or seller-breach penalties.
- The 7% RINOVYX platform fee is recognized on verified receipt according to the current immediate-recognition policy. The seller's remaining 93% is paid directly by the buyer to the seller and is outside RINOVYX custody.
- No real-money flow, live SMS/provider activation, legal seller-contract publication, production migration, merge, or deploy is authorized by this audit.

## 5. Environment and security gates

The config schema in `src/core/config.ts` defaults `RINOVYX_AUTHENTICATED_API_ENABLED` to false. Authenticated staging requires explicit enablement and validated database, OIDC, audience, encryption, HMAC and buyer-contact encryption settings. Staging modes require `NODE_ENV=staging`, `HOST=0.0.0.0`, and the appropriate audit-storage mode. Free staging additionally requires PostgreSQL audit storage and disables in-process delivery-deadline workers.

This source-level configuration is not evidence that the connected Render service or Neon database currently has matching values. Verify runtime configuration and connectivity through read-only service inspection before changing any environment variables or database state.

The OIDC/session composition is implemented in source, but actual provider-backed login, callback, session refresh/revocation, CSRF and least-privilege runtime database behavior must be demonstrated by current exact-head tests and staging smoke tests. Do not infer operational readiness from configuration types or unit tests alone.

## 6. Initial open engineering work

1. Refresh CI and Browser E2E for the latest branch SHA; inspect failures and logs rather than relying on earlier runs.
2. Run the exact-head typecheck, build, migration-source validation, unit/API suite, security suite, process lifecycle suite, PostgreSQL RLS integration and browser tests in CI.
3. Review migration 200 and the complete 001–200 migration chain for ordering, idempotency, privilege and rollback/recovery assumptions; rehearse only against disposable PostgreSQL first.
4. Reconcile PR #365 with the latest product/financial decision register and PRs #369/#371. Review changed-file overlap and dependencies before any merge proposal.
5. Produce a route inventory (method, path, auth class, permission, tenant boundary, idempotency and tests) from the actual mounted router composition.
6. Produce a database inventory mapping each V1 entity to tables, RLS policy, executor role, API writer/reader and relevant migration.
7. Trace buyer and seller journeys end-to-end: seller onboarding and product publication; public discovery; buyer order intent/deposit; authorized deposit verification; order status; seller delivery notice; buyer response/case; refund/reversal and buyer wallet where applicable.
8. Verify actual free staging resource state, migration ledger and runtime connectivity without applying migrations or changing paid resources.
9. Prepare engineering integration contracts for new approved UX/UI artifacts. Do not edit design-only assets, graphic files, brand assets, or the design team's PR.

## 7. Change and acceptance rules

- Keep engineering changes on this branch or narrowly scoped child branches.
- Never edit design-owned assets or PR #377 from this branch.
- Never overwrite work from the design team or another engineering PR.
- Before a merge proposal, inspect file overlap, migration ordering, API contract compatibility and exact-head test results.
- Never merge, deploy, alter production, apply migrations to shared Neon, activate live payment/SMS, or enable gated financial operations without the explicit approval required by the project governance.
- Update this audit snapshot only when new evidence is observed; distinguish source inspection, automated test evidence, staging evidence and production evidence.


## 8. Route, data and PR dependency audit — 2026-12-26

A source-level route/data inventory was added at:
`docs/audits/RINOVYX-V1-ROUTE-DATA-INTEGRATION-INVENTORY-2026-12-26.md`.

It records the actual public/authenticated mount order, endpoint groups, observed permission identifiers, partial entity-to-table map, disabled buyer checkout gates, RINA scope, and known test-coverage mapping gaps. It also documents the proposed migration stack:
- PR #369 → migration 201: actual restricted OIDC/session runtime ACLs.
- PR #370 → migration 202: exact customer-facing label «کارمزد رینوویکس», V6 policy and V11 seller terms.
- PR #371 → migrations 203–204: refund chronology and buyer-contact disclosure gates.

All three PRs remain open, draft and unmerged, each based on the same integration baseline. They must be reconciled into one serially rebased engineering stack before a combined migration rehearsal. PR #369 overlaps this branch's CI workflow edits; PR #370 changes `public/index.html`, which also changes in design PR #377. Preserve design-owned visual work and resolve only the approved fee wording/content semantics. PR #377 remains untouched.

On PR #369's exact head, CI, Core Engine, PostgreSQL 17 migration rehearsal and Browser E2E succeeded. On PR #371's exact head, CI, Core Engine and Browser E2E succeeded. PR #370's earlier runs succeeded, but runs associated with its latest push were cancelled; its exact-head green result remains unverified.

The new inventory documentation commit is `a927abaab093724bce9376dcbb422aab027828c7`; its follow-up permission/idempotency coverage note is tracked in the inventory document. A fresh exact-head CI and Browser E2E cycle was triggered after the inventory update. Do not copy earlier green results forward to a later SHA.


## 9. Integration preflight findings

A separate preflight review of PRs #369–#371 is recorded in:
`docs/audits/RINOVYX-V1-INTEGRATION-PREFLIGHT-FINDINGS-2026-12-26.md`.

It identifies two PR #370 contract blockers before stack composition:
1. V11 seller terms promise three assistants, while the approved V1 scope and mounted runtime expose RINA marketing only; buyer/seller companions are V2.
2. V11 terms promise a 7% rate for future categories, while migration 202 inserts eight category rows and the API currently requires exactly eight rows.

The customer-facing «کارمزد رینوویکس» label and immediate recognition after independently verified `deposit_verified` are aligned with the approved financial boundary. PR #371's refund chronology and verified-deposit contact disclosure changes are important and must be retained. PR #369's narrow runtime ACLs must be combined with this branch's CI trigger filters. PR #377 remains design-owned and untouched.

No application source, design asset, database, PR merge or deployment was changed by this preflight finding; it is documentation-only.
