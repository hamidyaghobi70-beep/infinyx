# RINOVYX V1 — Integration Preflight Findings

**Date:** 2026-12-26  
**Repository:** `hamidyaghobi70-beep/infinyx`  
**Engineering branch:** `engineering/rinovyx-v1-engineering-audit-20261226`  
**Purpose:** Record source-level blockers before composing the open PR stack 369–371. No application, design, database or production behavior is changed by this document.

## 1. Exact-head test evidence

| PR | Head SHA | Observed checks |
|---|---|---|
| #369 | `229bdeeaf1b9da43a0e046cb16a63787619b7480` | CI, Core Engine, PostgreSQL 17 migration rehearsal and Browser E2E all succeeded |
| #370 | `44bfb777f84078be124e7cf89c4a8d1478b11963` | CI, Core Engine and Browser E2E succeeded on earlier runs; later reruns on the same head were cancelled |
| #371 | `8df88f980ec429f372d450f2bc9c38576fc2b03d` | CI, Core Engine and Browser E2E all succeeded |
| Engineering audit | `44822d0908a5ca4adc074bdd19822816e1e3e91d` | Full CI (9/9) and Browser E2E (2/2) succeeded |

These are separate branch runs. They do not prove that the combined PR stack passes.

## 2. PR #370 product/legal wording findings

### 2.1 V1 assistant scope contradiction — BLOCKER

The V11 seller terms constant in `src/core/rinovyx-commission-terms.ts` currently says that RINOVYX provides “سه دستیار مستقل فروشنده، خریدار و بازاریابی” (three independent seller, buyer and marketing assistants).

The approved V1 scope is RINA marketing assistant only. Buyer and seller companion assistants are deferred to V2 and are not mounted by the current authenticated router. The V11 seller terms must not promise the two V2 assistants as currently available V1 services.

**Required resolution:** revise the V11 legal text to accurately describe the active V1 services, recompute its SHA-256 digest, update migration 202 to store the exact new digest, update API expectations and tests, and ensure the seller acceptance flow presents the same exact text and digest. Preserve immutable prior acceptance versions; do not rewrite historical records.

### 2.2 Future category promise vs fixed eight-row API check — CONDITIONAL BLOCKER

The V11 terms state that the 7% rate applies to all current and future categories and that adding a category never changes the rate. Migration 202 currently inserts exactly eight category rows. The commission policy read handler in `rinovyx-commission-router.ts` rejects the policy unless `rates.length === 8` and every row is 700 basis points.

For the current eight V1 categories, this is internally consistent. For a future category, the policy text promises coverage but the API's exact-eight-row invariant will return a policy mismatch until code and policy data are updated.

**Required resolution:** either explicitly scope the V11 promise to the eight currently approved categories, or implement a forward-compatible category-rate policy and tests. Do not silently relax the exact-eight-row validation without proving the category registry, immutable order snapshots and acceptance semantics.

### 2.3 Fee recognition wording — ALIGNED

The V11 terms correctly label the customer-facing amount exactly «کارمزد رینوویکس». They state that the 7% becomes RINOVYX revenue only after independent evidence reconciliation and immutable `deposit_verified` recording, without waiting for seller acceptance, delivery, buyer confirmation or the two-hour window. They also keep the seller's 93% direct settlement outside RINOVYX custody. This matches the current approved financial boundary.

The terms also preserve the possibility of a separately authorized, append-only revenue reversal for a legally/contractually valid refund. Do not simplify this into “deposit is always non-refundable”.

## 3. PR #371 financial/privacy findings

- Migration 203 adds a tenant-context-bound SECURITY DEFINER trigger owned by the dedicated NOLOGIN refund executor. It serializes refund ledger writes on the order row and rejects refund initiation before verified deposit receipt, or completion before its matching initiation. The function is revoked from PUBLIC, `infinyx_app` and the runtime role. The temporary schema/trigger/SET grants are revoked after trigger creation.
- Migration 204 changes buyer-contact disclosure to require a storefront deposit order, accepted `storefront-deposit-v1` terms, a verified deposit event, an eligible order state, and absence of a seller-rejected event. It deliberately does not rely on the legacy `buyer_contact_shared_at` timestamp. Shipping disclosure additionally requires the explicit shipping-sharing timestamp.
- Preserve the direct-settlement legacy branch for `storefront-direct-settlement-v1`; do not inadvertently expose shipping data before its consent timestamp.
- Combined PostgreSQL rehearsal must test tenant mismatch, seller rejection, missing/invalid terms, missing deposit verification, direct-settlement legacy orders, refund chronology, concurrent refund initiation, and replay/idempotency.

## 4. PR #369 security findings

- Migration 201 restores only the needed OIDC/session privileges to NOLOGIN `infinyx_app`; the restricted LOGIN `rinovyx_runtime` inherits them rather than receiving broad direct grants.
- The auth metadata tables listed in its documentation do not currently have RLS in the inspected staging schema. Their runtime SELECT access is table-level and constrained by application queries, not per-user database isolation. Record this as a residual security limitation; evaluate a future stronger boundary without widening runtime grants.
- PR #369 changes `.github/workflows/ci.yml`, which overlaps the engineering branch's CI branch-filter change. Resolve this by combining the required restricted-role fixture changes with the engineering branch trigger filters; do not discard either side.
- The staging migration workflow in PR #369 must remain free of broad default privileges. Its filename mentioning free Neon staging does not authorize running it against any live Neon database.

## 5. Design branch boundary

PR #377 remains design-owned and must not be modified by this engineering branch. PR #370 also changes `public/index.html` and `public/rinovyx-seller-navigation.js`; these are conflict-prone UI/content files.

Do not copy PR #370's `public/index.html` over PR #377's design work. Resolve the customer-facing «کارمزد رینوویکس» wording through a narrow, reviewed semantic change after the visual implementation is stable. Preserve all design assets and CSS ownership.

A source review of PR #377 also shows that it changes multiple visual files, including `public/companion.html`, `public/marketplace.html`, `public/platform-finance.html`, and the seller panel. Those files are explicitly outside this engineering workstream.

## 6. Safe integration sequence

1. Correct the V1 assistant promise in V11 terms and synchronize its digest across migration, API and tests.
2. Resolve the eight-category/future-category contract decision and add regression tests.
3. Reconcile PR #369's CI workflow changes with the engineering branch CI trigger filters.
4. Compose migrations 201, 202, 203 and 204 in numeric order on an isolated integration branch, including all corresponding source files, tests and docs. Do not merge the three PRs independently into the base.
5. Keep PR #377 UI assets and public page implementation untouched; port only approved fee wording later through a narrow conflict resolution.
6. Run a fresh full CI, Browser E2E and PostgreSQL 17 historical migration rehearsal on the exact combined head. Prove a second migration run is a no-op in a disposable database.
7. Only after all gates pass, prepare a reviewable draft integration PR. No merge, deploy, live migration, payment, SMS activation or paid service is part of this preflight.

## 7. Explicit non-actions

No branch was merged, no PR was merged, no production/staging database was modified, no real payment or refund was initiated, no SMS provider was enabled, and no design-owned file was edited as part of this preflight.

## Follow-up — V11 scope correction prepared (2026-12-26)

The two V11 scope blockers identified above have been corrected in isolated draft PR #379, stacked on PR #370:

- V1 seller-facing terms promise only the active RINA marketing assistant; independent buyer and seller assistants are not promised for V1.
- The 7% RINOVYX fee is limited to the eight currently approved V1 categories. Future categories require a separately approved, versioned policy, matching rate registration, updated terms, and valid acceptance.
- The V11 SHA-256 digest is synchronized across the terms source, migration 202, and the corresponding tests.
- The migration's human-readable policy title now identifies the eight approved V1 categories.
- The 7% rate, the seller's direct collection of the remaining 93%, the `deposit_verified` revenue-recognition gate, append-only refund reversals, and buyer statutory rights are unchanged.

**Review state:** PR #379 remains draft and unmerged. A partial CI attempt on the pre-title-update commit completed some jobs successfully but was superseded/cancelled before all jobs finished. The latest title-and-regression-test commit has no associated workflow run visible yet. Therefore this correction is prepared, not fully CI-verified.

**Integration gate:** Do not merge PR #370 or #379 yet. The PR #377 design branch remains untouched. Its overlap with PR #370 in `public/index.html` and `scripts/test-rinovyx-browser.mjs` requires a deliberate UI-preserving reconciliation. Migrations 201–204 must still be validated together on one exact candidate head before any merge or deployment.

## Follow-up — database guard compatibility and design-branch ancestry (2026-12-26)

### V11 category-family guard

The first PostgreSQL historical-migration rehearsal for the corrected V11 terms failed at migration 202 because migration 148's `enforce_rinovyx_universal_commission_rate()` trigger accepted only the legacy `rinovyx-flat-7-percent-universal-categories-*` policy family. The new, explicitly scoped V1 policy identifier was therefore rejected before category rows could be inserted.

The correction is prepared in draft PR #379:
- Migration 202 uses `CREATE OR REPLACE FUNCTION` for the existing guard, preserving its trigger attachment, owner and existing grants.
- The legacy universal policy family remains accepted for historical compatibility.
- The new `rinovyx-flat-7-percent-eight-approved-categories-*` family is accepted only for the eight enumerated V1 category codes.
- Every inserted rate must still equal exactly 700 basis points.
- Migration 148 and earlier historical migrations are unchanged.
- Regression tests assert the new family, exact eight-code allowlist, rate invariant, and migration policy digest.

The failed rehearsal used disposable CI PostgreSQL only. No live database was modified. A fresh full CI/Core Engine/Browser E2E run has been queued on the corrected commit; success is not yet established.

### PR #377 ancestry

PR #377 is not based directly on the staged integration baseline. Its base branch `feat/rinovyx-visual-design-studio` is 146 commits ahead of the integration baseline SHA `89efb36ef262046fc88bb50c3a1137cef6992663`. PR #377's head is 282 commits ahead of that baseline. A blind merge or using PR #377 as the integration base would therefore import a much broader history than the PR's visible UI file list suggests.

Keep PR #377 untouched. Before integration, reconcile its intended UI changes as a reviewed file-level patch onto the engineering candidate, preserving the design-owned assets and manually reconciling the overlapping `public/index.html` and `scripts/test-rinovyx-browser.mjs` changes. Do not use the design branch as a direct integration base without a separate ancestry review.

### Canonical V11 digest correction

The first guard-compatible rehearsal then exposed a second issue in the newly calculated V11 digest: the calculation included the TypeScript declaration prefix instead of hashing only the exact template-literal text returned to sellers. The RLS integration test correctly rejected the mismatch.

The digest has now been recalculated from the exact string between the template backticks and synchronized in migration 202 and the core/migration regression tests:
`3c63df45725ebf01f55f609cc99c80d4478454533fc9de189a5cbbdce5e42273`.

The failed run's historical migration upgrade initially passed with the first guard-compatible version; a subsequent attempt to restrict the legacy universal family conflicted with the existing historical migration test that intentionally verifies its backward-compatible future-category default. The guard was therefore narrowed only for the new V1 family, preserving the legacy behavior. A fresh CI, Core Engine and Browser E2E run has been queued on the corrected commit `4420ee8609d63ae343177ef8e13f7984921d8591`. Final status remains pending.

### Documentation alignment and latest verification run

The financial reconciliation contract and master requirements have also been updated to state that the 7% rate applies to the eight currently approved V1 categories only; future categories require a separately approved, versioned policy and valid seller acceptance.

The latest draft PR #379 head is `ceaff4f726b141e41f48a87e2792dd254e0e350f`. Fresh CI, Core Engine and Browser E2E runs are pending:
- CI: `51968730613`
- Core Engine v1: `51968730625`
- Browser E2E: `51968730591`

The previous RLS run on commit `52d0bb3c38a56c87e051b87b26458f3f6317dea1` failed because the digest had been calculated from the TypeScript declaration prefix plus the template, rather than the exact template contents. The corrected digest is now `3c63df45725ebf01f55f609cc99c80d4478454533fc9de189a5cbbdce5e42273`. The historical migration rehearsal passed after the category-guard correction; the latest corrected run must still prove the digest and RLS path together.

## Combined candidate staged on PR #381 (2026-12-26)

A file-level integration candidate has been assembled on `fix/rinovyx-v1-integration-candidate-20261226`, based exactly on PR #369's head. It contains migrations 201, 202, 203 and 204 in numeric order, the corresponding API/core changes, tests and aligned financial documentation. PR #377 was not imported.

- Draft PR #381 targets PR #369's fix branch so the full validation workflows are eligible to run.
- CI run: `51969555907`
- Browser E2E run: `51969555915`
- Core Engine v1 run: `51969555997`
- All three were active at the time of this note; no final result is claimed.
- PR #380 was closed as a duplicate candidate after PR #381 was created; it was not merged.

The candidate is still draft. Do not merge PR #369 or #381, deploy, or apply migrations to a live database until exact-head CI, Core Engine, Browser E2E and the combined migration rehearsal all pass and the UI/design ancestry is reconciled.

## UI/design file-level integration candidate (2026-12-26)

A separate draft stack PR #382 has been created on top of PR #381:
- Branch: `fix/rinovyx-v1-ui-design-integration-20261226`
- It transplants the reviewed UI/design, route and test files rather than importing the 146-commit design-branch ancestry. The current PR diff shows 39 files: the UI/design set plus the two shared migration-202 guard/test sync files carried forward from the updated backend base.
- It includes the lilac visual system, marketplace and seller pages, buyer wallet/saved items, order support, platform cases/finance, seller invite, and approved SVG artwork.
- It includes only the necessary `src/api/app.ts` and route tests from the design branch to serve the new pages.
- The V2 companion/Ario page and its tests are excluded; the browser E2E script now tests the V1 RINA path and does not load the deferred companion assets.
- Seller-facing fee text and the homepage commission explanation are aligned to the eight approved V1 categories and the term "کارمزد رینوویکس".
- The seller workspace browser theme color is set to the light lilac brand background; the official logo asset is reused without modification.

PR #382 runs on its exact head `592e71658ae372e59a249fca2fd26f49f7144ca0`:
- Core Engine v1: `51970762419`
- Browser E2E: `51970762420`
- CI: `51970762487`

At the time of this note, all three PR #382 workflows were pending/in progress. The previous PR #381 combined backend candidate had successful PostgreSQL RLS, historical migration upgrade, OIDC/PostgreSQL interoperability, Browser RTL and WebKit E2E; its remaining CI macOS job was still queued. No merge or deployment has occurred.

### Final tightening of the category-rate database guard and V1 avatar test

The category-rate guard in migration 202 preserves the historical universal policy family and its 700-basis-point default for backward compatibility. The new `eight-approved-categories-v7` family is restricted to the eight approved V1 category codes and exactly 700 basis points. The active V1 API and seller terms use only this new family; future categories require a separately approved policy version and acceptance. Historical rows and migration 148 remain unchanged.

On the UI stack, the first browser run correctly caught an outdated assertion that expected RINA artwork as a CSS background. The new design uses an actual `img.rina-photo` element. The test now checks the exact approved asset path and successful image decode; the obsolete Ario/companion tests remain excluded from V1.

New exact-head runs are pending:
- PR #381: CI `51971599681`, Core Engine `51971599695`, Browser E2E `51971599690`.
- PR #382: CI `51971611249`, Core Engine `51971611237`, Browser E2E `51971611235`.

The earlier browser failure is not being hidden: the assertion was corrected to test the actual image element, and the fresh full browser suite must pass before the UI stack is considered validated.

## Latest exact-head reruns after preserving legacy policy behavior (2026-12-26)

The migration guard was restored to the compatibility design validated by the historical migration suite: the legacy universal family retains its 700-basis-point default for backward compatibility, while the new V1 `eight-approved-categories-v7` family is restricted to the eight approved category codes. The active V1 API and seller terms use only the new family.

Current exact heads and runs:
- PR #381 head: `91eb24cd6ccd1f1e709e3a20aa5ec7b1ad0d2721`
  - CI: `51972163323`
  - Core Engine: `51972163433`
  - Browser E2E: `51972163327`
- PR #382 head: `19cc5f5452966deab16218ceb332adec85335d09`
  - CI: `51972176949`
  - Core Engine: `51972176956`
  - Browser E2E: `51972176929`

At the latest refresh, PR #381 RTL E2E had passed and WebKit was in progress; PR #382 Core Engine Windows and Browser RTL had passed, with remaining jobs queued or in progress. No final all-green result is claimed.

### Founder-approved logo and icon provenance gate

The design stack now carries forward the 2026-12-26 brand direction: violet/purple/magenta/lilac interfaces, very light lilac page backgrounds, no green, and blue/cyan/turquoise only within the unchanged logo. The brand reference document has been updated to the current saved logo reference and confirms that the app icon is a separate asset.

The existing repository file `public/assets/rinovyx-official-logo.webp` is reused without modification in the homepage and seller workspace. It visually matches the saved-reference description, but its exact binary identity has not been verified against the 2026-12-26 saved reference. It is therefore treated as the current repository logo candidate, not certified as the master binary. The exact asset verification remains a release gate; no generated or altered logo substitute was created.

## Latest PR #382 visual integration head

After aligning the repository brand reference document and removing "official" provenance claims from the candidate image alt text, PR #382 now points to `1d4e9a879ac5098c9d6f4e4979a4e77eb2d6107d`. Its current diff is 39 files, including the updated brand reference and no companion, design-studio or command-center pages.

Fresh exact-head checks:
- Core Engine v1: `51972609351`
- Browser E2E: `51972609406`
- CI: `51972609427`

All three runs were queued at the time of this note. Earlier exact-head browser RTL/WebKit runs passed after correcting the RINA image-element assertion; the latest head must still pass again.

## Founder-palette QA correction and latest validation (2026-12-26)

A further inspection found legacy electric-light and seller CSS still contained old blue/cyan/green tokens and dark/amber rules, even though the lilac art-direction stylesheet is loaded later. To prevent those legacy tokens from leaking into interface states, the UI branch now has a final palette guard in `public/rinovyx-art-direction.css`:
- remaps legacy blue/cyan/green/success/info/warning semantic variables to violet/purple/magenta;
- remaps common success, info, warning, metric and status accents to lilac/violet;
- keeps green absent and reserves blue/cyan/turquoise for the unchanged logo only;
- retains the very light lilac page canvas, white/pale-lilac surfaces, and the approved restrained purple/magenta accents.

The visual QA matrix was rewritten to reflect the founder's latest direction: very light lilac page backgrounds (not medium lilac), white/pale-lilac cards, no dark page or navigation surfaces, no green, no blue/cyan outside the logo, and champagne gold only as a tiny optional detail. The matrix explicitly keeps latest-head screenshot review as pending.

Current PR #382 exact head: `9c1b5f82a0ab004ee03a92822a3fe293c3a731c1`
- CI: `51973082719` — Windows 22 in progress; remaining jobs queued.
- Core Engine: `51973082732` — all three platform jobs queued.
- Browser E2E: `51973082762` — RTL and WebKit jobs queued.

PR #379 current CI `51972132664`: all completed jobs passed; macOS 24 remained queued. Core Engine `51972133110`: Ubuntu and Windows passed; macOS remained queued. Browser E2E `51972132954` passed. PR #381's previous browser run `51972163327` passed; its CI and Core Engine runs remained queued at last refresh. None of these candidates is merged.

### Marketplace-specific legacy color cleanup

A second targeted pass found additional legacy marketplace product-photo gradients and saved-state styles that could retain green/blue even after the global semantic token remap. The UI branch now overrides those specific marketplace selectors: product fallback/photo surfaces, shop cards and avatars, saved product/seller states, links, focus rings and disabled states use the approved violet/lilac family. The official logo asset remains untouched.
 
Latest PR #382 head after this pass: `5282cffadfa58b70d40486dc054fb1cf7efe21a9`
- CI: `51973271439` (all jobs queued at first refresh)
- Core Engine: `51973271458` (all platform jobs queued)
- Browser E2E: `51973271430` (run pending; jobs not yet populated)

These runs must complete before this CSS pass is considered validated.
