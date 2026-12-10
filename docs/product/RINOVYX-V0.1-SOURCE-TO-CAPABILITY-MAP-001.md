# RINOVYX V0.1 Source-to-Capability Map 001

- Status: WORKING INVENTORY
- Baseline: `f649017880e517f660295b05a7c480d92958496c`
- Working branch: `integration/rinovyx-v0.1-product-unification-clean-20261211`
- This document records source locations and dependencies only; it does not approve or perform merges.

## 1. Seller and store foundation — PR #163

| Capability | Candidate source | Required dependency / concern |
|---|---|---|
| Dashboard metrics | `src/api/rinovyx-dashboard-router.ts` | Existing tenant auth, dashboard query contract |
| Store profile | `src/api/rinovyx-store-router.ts` | Store schema and tenant ownership |
| Customers / leads | `src/api/rinovyx-customer-router.ts` | Migration 030 lead conversion; reconcile with any other 030 lineage |
| Follow-up workflow | `src/api/rinovyx-follow-up-router.ts` | `customer_follow_ups`, tenant-scoped transaction/RLS |
| Marketing agent | `src/api/rinovyx-marketing-agent-router.ts`, `src/api/rinovyx-marketing-router.ts`, `src/api/rinovyx-analytics-agent-router.ts` | Deterministic local agent services, bounded tenant data access |
| Sales assistant | `src/api/rinovyx-sales-assistant-router.ts`, `src/core/rinovyx-sales-assistant.ts` | Prepared responses; no paid AI dependency |
| Orders | `src/api/rinovyx-order-router.ts` | Order lifecycle, buyer privacy, receipt evidence, financial snapshot |
| Commission | `src/api/rinovyx-commission-router.ts`, `src/core/rinovyx-commission-policy.ts` | Approved rates only; OFG-02 evidence; independent finance permissions |
| Finance console | `public/platform-finance.html`, `src/api/platform-finance-router.ts` | Separate platform staff authorization; never tenant-owner verification |

PR #163 also introduces migration 030 for lead conversion and migrations 040-046 for suspension/outbox and buyer receipt foundations. The 040-046 files are not to be copied wholesale: 040 and 042-046 implement the excluded suspension line; 041 receipt evidence requires explicit dependency mapping. The migration 030 identity must be reconciled against the separate revenue/OFG line before any combined candidate is created.

## 2. Seller guidance and capacity — PRs #169-#171

- PR #169: `public/help.html`, `public/index.html`; buyer/seller help content.
- PR #170: `public/help.html`, `public/index.html`, `public/platform-finance.html`; contextual guidance.
- PR #171: `migrations/042_rinovyx_free_active_product_capacity.cjs`, `src/api/rinovyx-store-router.ts`, product-capacity tests and seller panel changes.
- Product capacity must match the approved plan matrix. Do not copy migration 042 until the migration inventory is globally reconciled.

## 3. Product taxonomy and commission — PR #173

Candidate files include:
- `migrations/043_rinovyx_product_taxonomy.cjs`
- `migrations/044_rinovyx_category_commission_policy.cjs`
- `migrations/045_rinovyx_net_merchandise_commission_basis.cjs`
- `src/core/rinovyx-commission-basis.ts`
- `src/api/rinovyx-commission-router.ts`
- `src/api/rinovyx-order-router.ts`
- Corresponding API, core and PostgreSQL tests.

The category schedule must be reconciled to the Founder-approved rates. The commission basis must not assume missing discount allocation, tax, shipping, or other charge values. The PR's suspension router changes must be excluded where they introduce automatic suspension semantics.

## 4. Buyer checkout and independent finance — PR #174

Candidate APIs:
- `src/api/rinovyx-buyer-capability-router.ts`
- `src/api/rinovyx-payment-instruction-router.ts`
- `src/api/platform-finance-router.ts`
- `src/api/rinovyx-authenticated-router.ts`

Migration line 046-047 belongs to buyer checkout and capability status. PR #174 was reported non-mergeable and must be reconciled with its exact predecessor before selection. Buyer receipt evidence is not equivalent to verified payment; independent finance review remains required.

## 5. Private media and receipt review — PR #175

Candidate migrations 048-050 and media/receipt API files are subject to the scanner-attestation blocker documented in PR #183. PR #184's later hardening and PR #185's finance/account boundary must be evaluated against the exact base before any source is reused. Keep uploads disabled and fail-closed.

## 6. Hybrid revenue and multilingual panel — PRs #177-#178

- PR #177: subscription/commission architecture, plan catalog and entitlement code. Several design documents remain proposals; payment gateway execution is not part of this first private integration.
- PR #178: `public/demo.html`, `public/demo-icon.svg`, `public/demo-sw.js`, `public/demo.webmanifest`, private demo workflow, pricing/entitlement docs and app wiring.
- PR #178 is a local/private demo panel. Its UI is a reference for the product surface, not proof of connected production workflows.
- The approved current plan pricing/capacity must be reconciled against the plan matrix before implementation.

## 7. Growth and intelligence — PR #182

- `public/demo.html` changes the PR #178 panel.
- `scripts/test-rinovyx-private-demo.mjs` adds browser-level checks.
- PR #182 is based directly on PR #178. Integrate the pair as a unit only after replacing local/demo-only behavior with canonical authenticated APIs.

## 8. Migration and security blockers

The source-grounded PR #183 audit identifies cross-line migration prefix collisions:
- 030: lead conversion vs daily settlement ledger in the revenue/OFG line.
- 047: buyer capability status, subscription billing and OFG-02 financial snapshots.
- 048: product images vs OFG-02 financial evidence.
- 049: buyer receipt upload vs OFG-02 consumer provenance.

The complete candidate must have one unique, deterministic migration manifest. Never renumber a migration that may have been applied in a shared environment; use a reviewed forward-only correction if required. The audit also identifies the need for distinct migration, tenant-app, platform-finance, buyer-capability and scanner-verifier roles in disposable PostgreSQL tests.

## 9. Selected implementation order

1. Reconcile exact baseline ancestry and the current security boundary.
2. Extract seller/store/product/customer/follow-up API and UI behavior from PR #163 without suspension files.
3. Reconcile product capacity and taxonomy/commission requirements against approved commercial decisions.
4. Implement buyer checkout and payment evidence only after the OFG-02 data contract and migration IDs are reconciled.
5. Keep media uploads fail-closed until scanner attestation and negative PostgreSQL tests pass.
6. Connect the multilingual panel and growth suite to the canonical API.
7. Build Android only from the verified integrated commit.

## 10. Explicitly excluded from this integration pass

- Automatic merchant suspension, suspension scheduler/worker and related outbox.
- Live subscription gateway, real payment capture, payout and money movement.
- Upload activation without independently verifiable scanner attestation.
- Production DDL, production deployment and public release.
- Paid AI calls by default.
