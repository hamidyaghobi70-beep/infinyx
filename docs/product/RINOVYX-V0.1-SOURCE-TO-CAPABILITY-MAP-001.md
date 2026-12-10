# RINOVYX V0.1 Source-to-Capability Map 001

- Status: ACTIVE IMPLEMENTATION MAP
- Baseline: `f649017880e517f660295b05a7c480d92958496c`
- Working branch: `integration/rinovyx-v0.1-product-unification-clean-20261211`
- Main branch and production remain unchanged.

## 1. Actual clean-baseline product

The baseline already contains an API-connected seller application. Do not copy the same routes from PR #163 or replace the live panel with PR #178's local-data demo.

| Capability | Existing source | Current boundary |
|---|---|---|
| Authenticated workspace/session | `src/api/authenticated-app.ts`, `src/api/rinovyx-authenticated-router.ts` | OIDC BFF, PostgreSQL session, CSRF and tenant authorization |
| Dashboard and workspace | `src/api/rinovyx-dashboard-router.ts`, `src/api/rinovyx-workspace-router.ts` | Read-only tenant-scoped data |
| Store profile and products | `src/api/rinovyx-store-router.ts` | Tenant/RLS checks; 3 active products on Free |
| Opportunities and customers | `src/api/rinovyx-customer-router.ts` | Manual records and campaign attribution |
| Follow-ups | `src/api/rinovyx-follow-up-router.ts` | Internal reminders; no automatic messaging |
| Manual seller orders | `src/api/rinovyx-order-router.ts` | Draft/confirm/fulfill lifecycle; recorded totals are not proof of payment |
| Campaigns and marketing agent | `src/api/rinovyx-marketing-router.ts`, `src/api/rinovyx-marketing-agent-router.ts`, `src/core/rinovyx-marketing-agent.ts` | Deterministic local planning; no publishing, paid AI or ad spend |

Migration 055 adds Facebook as a first-class campaign channel and customer-opportunity source. The local marketing agent now prepares Facebook-specific drafts alongside Instagram, website, referral and offline content. This does not connect Meta accounts, publish posts, message customers or spend on ads; those actions remain disabled pending a separately authorized Meta integration.
| Customer reply assistant | `src/api/rinovyx-sales-assistant-router.ts`, `src/core/rinovyx-sales-assistant.ts` | Seller-reviewed draft only; no message delivery |
| Commission and settlement | `src/api/rinovyx-commission-router.ts`, `src/core/rinovyx-commission-basis.ts` | Assessment remains fail-closed until buyer receipt, financial snapshot and store agreement evidence exist |
| Platform finance | `src/api/platform-finance-router.ts` | Separate finance pool and MFA assertion; no fallback to tenant app pool |
| Buyer capability status | `src/api/rinovyx-buyer-capability-router.ts`, mounted by `src/api/authenticated-app.ts` | Read-only checkout status; receipt submission is intentionally disabled |
| Seller panel | `public/index.html` | Calls authenticated APIs; not PR #178's local/demo data |
| Buyer/seller help | `public/help.html` | Public disclosures and product limitations |
| Finance panel | `public/platform-finance.html` | Separate platform staff surface |

## 2. Baseline migration manifest and conflicts

The clean baseline contains 49 migration files: 001-016, 020-039 and 042-054. The missing numeric prefixes are not permission to transplant migrations from another branch.

Important existing identities:

- 023-029: store/products, customers/leads, follow-ups, orders, workspace bootstrap and marketing campaigns.
- 030: `rinovyx_daily_settlement_ledger`.
- 035-039: settlement cutoff reference, disputes/adjustments, submitter separation, identity revocation and platform staff authorization.
- 042: Free active product capacity, enforced at 3 products.
- 043-045: product taxonomy, category commission policy and commission basis.
- 046-047: buyer checkout/payment evidence schema and buyer capability status.
- 048-050: product image, buyer receipt and finance review schema.
- 051: revokes ordinary app access to sensitive scan-state transitions.
- 052-054: platform-finance role boundary, MFA assertions and account-security lock ordering.

**Critical migration collision:** PR #163's separate migration 030 is for lead conversion, while this baseline's migration 030 is the daily settlement ledger. Customer campaign attribution is already supported by baseline migration 029. Never copy or renumber PR #163's migration 030.

Migrations 043-050 are already in this baseline; do not copy them again from PR #173-#175. No migration has been executed or changed in this integration slice.

## 2A. Buyer checkout blockers confirmed from the existing schema

The buyer checkout domain-foundation and capability-issuance drafts on PR #174 are explicitly **not approved**. Their read-only findings are consistent with the clean baseline:

- There is no public store handle or published-store state; `tenants.id` is internal and must not be accepted as a public buyer selector.
- Products have no published/purchasability state, stock quantity, variant or reservation model.
- The current order schema requires total = merchandise subtotal and has no complete immutable quote for discounts, shipping, tax or other configured charges.
- Migration 046 requires an existing order and payment-instruction version. It does not create customer/order/items or issue a buyer capability.
- Migration 047 exposes status lookup only. The buyer capability router has no create/issue endpoint.
- The seeded buyer disclosure is inactive. A verified seller payment instruction and active disclosure are prerequisites.
- The checkout row has one immutable capability hash and no safe capability-rotation history for a lost/compromised link.
- The seller order API is authenticated and tenant-scoped; it must not be reused as a public buyer checkout endpoint.

**Decision:** do not implement public buyer preview/place or seller-issued checkout links against the current schema. First obtain approval for the public-store, purchasability/stock, complete pricing snapshot, capability rotation and disclosure contracts; then design a reconciled migration chain and validate it against a disposable PostgreSQL fixture. The public buyer journey remains disabled.

## 3. Founder policy and runtime corrections

- No automatic merchant suspension. Customer attribution and marketing campaign operations must not be blocked by a suspension table or automatic timer.
- The tenant suspension start/reactivate endpoints remain unavailable; independent finance review is a separate permission boundary.
- The daily settlement rule does not authorize an automatic suspension worker.
- Commission uses only explicitly approved category rates. Tools/equipment/parts and other unapproved categories have no active rate and must fail closed.
- Unknown discounts, tax, shipping and other charges must not be estimated or defaulted to zero.
- Commission assessment remains unavailable until verified buyer receipt, a complete evidence-backed financial snapshot and accepted store agreement are present.
- Buyer receipt upload remains disabled until a separately authenticated scanner/verifier can attest to the exact quarantined object and digest.
- Seller-facing records must not expose buyer direct-contact details.
- Paid plans are not purchasable until entitlement and payment activation are approved.

## 4. Work completed on this branch

- Removed suspension-table/advisory-lock gates from customer campaign attribution and marketing campaign create/activate/draft generation. Added regression assertions that these routes do not query suspension state.
- Corrected seller-panel copy to the approved 3-product Free limit and exact approved plan bands.
- Removed the image-upload action from the seller panel while scanner attestation remains incomplete; the panel now states that upload is disabled.
- Corrected help-center wording so it does not tell buyers to pay or upload receipts while public checkout is inactive.
- Corrected plan prices/capacity in help, aligned marketing-agent and sales-assistant labels, and replaced the rejected infinity mark with the R-only brand glyph across the three visible panels.
- Added Facebook as a draft-only marketing channel and opportunity source through forward migration 055; Meta account connection, publishing and paid ads remain inactive.
- The final custom R glyph is not yet installed. Current panels use the RINOVYX wordmark only; do not replace the removed infinity mark with a generic R or an unconfirmed logo variant.
- Added product-contract tests for the approved labels, capacity/pricing, and disabled buyer/media workflows.
- Added this integration branch to the CI branch filters. GitHub Actions has not yet reported a run for commits made through the connected GitHub integration; tests must not be described as passing until a run is observed.

## 5. Remaining implementation order

1. Continue hardening the existing seller panel/API as one connected product; preserve the current route contracts.
2. Build the public buyer catalog and checkout-creation flow only after the disclosure snapshot, privacy model and payment-instruction contract are reconciled.
3. Keep receipt submission unavailable until scanner/verifier attestation and negative PostgreSQL tests are complete.
4. Keep commission assessment blocked until the approved OFG-02 evidence and accepted store agreement are connected.
5. Add the Persian/English/Arabic language layer to the API-connected panel, not to the disconnected demo.
6. Reconcile subscription entitlements against the approved plan matrix; do not activate paid billing.
7. Build Android only from the verified unified web/API commit and test package identity/signing without uninstalling an existing app.

## 6. Draft PR disposition

- PR #163: reuse only genuinely missing compatible behavior; do not import duplicate route files or its conflicting migration 030.
- PRs #164-#165: exclude automatic suspension/growth-guard behavior.
- PRs #169-#171: reference help/capacity behavior only; corresponding baseline work is already present.
- PR #172: design reference only; upload stays disabled.
- PR #173: baseline migrations 043-045 already exist; compare semantics, do not transplant.
- PR #174: compare buyer contract gaps; do not assume public checkout creation exists.
- PR #175: baseline schema exists; scanner attestation remains a hard blocker.
- PR #177: use only after entitlement rules are reconciled to Founder-approved prices/capacities.
- PR #178 and #182: do not replace the connected seller panel with demo/local data.
- PRs #179-#180: live gateway and real payment remain excluded.
- PR #183: use as migration/security reference; no production database test is authorized here.

## 7. Explicit exclusions

- Automatic merchant suspension, suspension scheduler/worker and automatic enforcement.
- Live subscription gateway, real payment capture, payout and money movement.
- Upload activation without independently verifiable scanner attestation.
- Production DDL, production deployment and public release.
- Paid AI calls by default.
