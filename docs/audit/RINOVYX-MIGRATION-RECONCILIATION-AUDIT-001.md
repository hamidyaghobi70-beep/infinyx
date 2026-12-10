# RINOVYX Migration Reconciliation and PostgreSQL Validation Audit

**Date:** 2026-12-10  
**Status:** AUDIT — NO MIGRATIONS EXECUTED — NO MERGE/DEPLOY AUTHORIZED  
**Audited candidate:** PR #175 head `07dac10fc03aa8f1d5b7829e9163a1d700cc6709`  
**Repository:** `hamidyaghobi70-beep/infinyx`

## Executive disposition

The migration stack is not safe to execute or merge as currently composed. The immediate blockers are (1) duplicate migration prefix 047 across independent PR lines, (2) incomplete and divergent PR ancestry, (3) a migration syntax-check script that omits a migration file, (4) scanner-attestation bypass through app-role EXECUTE grants, and (5) a Neon test branch whose database has no application schema or migration ledger and therefore cannot validate the chain.

No production database was accessed. No migration, DDL, data backfill, role/grant change, payment operation, merge, or deployment was performed.

## Evidence and findings

### 1. Migration identity and PR ancestry

| Migration identity | PR / branch evidence | Finding |
|---|---|---|
| 046 `rinovyx_buyer_checkout_payment_evidence` | PR #174 buyer-checkout branch; inherited by PR #175 | Buyer checkout/payment evidence foundation |
| 047 `rinovyx_buyer_capability_status` | PR #174 / PR #175 ancestry | Buyer capability status function |
| 047 `rinovyx_subscription_billing_foundation` | PR #180, branch `feature/rinovyx-zarinpal-subscription-verification-adapter` | Same numeric prefix, different migration; cannot coexist unchanged |
| 048 `rinovyx_product_images` | PR #175 | Product-image metadata and scan transition |
| 049 `rinovyx_buyer_receipt_upload` | PR #175 | Buyer receipt upload and clean-receipt registration |
| 050 `rinovyx_buyer_receipt_finance_review` | PR #175 | Finance review workflow |

PR #174 targets `feat/rinovyx-product-taxonomy` at base SHA `7d858e57b8bbc28c593476ced35dc748f3aa8e48`, with head SHA `4b42cd613c59662be856e33e2552d3b369a2d567`; GitHub reports it not mergeable.

PR #175 targets `feat/rinovyx-buyer-checkout-payments` at base SHA `0c61a57bc3510816fc2f160342d2574193685806`, with head SHA `07dac10fc03aa8f1d5b7829e9163a1d700cc6709`; GitHub reports it not mergeable. Its base SHA is not the current PR #174 head SHA, so the ancestry must be reconciled rather than assuming the latest checkout changes are inherited.

PR #180 introduces a second migration 047 on a separate revenue-architecture base. Its integration point must be selected explicitly. Do not rename an already-applied migration and do not infer a new prefix from an incomplete branch.

### 2. OFG-02 migration status

PR #177 contains the Order Financial / OFG-02 logical migration plan and dependency documentation. The reviewed plan explicitly states that exact physical prefixes and SQL are deferred and that no executable SQL migration was created in that design PR. Its proposed financial units include immutable order snapshots, merchandise-line evidence, discount allocations, typed charge components, integrity/immutability controls, security policy/grants, and later receipt/commission consumer integration.

Therefore the OFG-02 prefixes 048/049 referenced as future reservations in related PR discussion are not verified executable migrations in PR #177. Treat them as reserved design dependencies, not as permission to renumber the current chain. Before assigning final numbers, locate the implementation branch and inspect its exact SQL and ancestry.

### 3. Migration checker maintainability (no current coverage gap found)

At the audited PR #175 head, `package.json` pins `node-pg-migrate@7.6.1` and defines `db:migrate:check` as a manually enumerated chain of `node --check` commands.

The previous audit statement that a second `030_rinovyx_lead_conversion_tracking.cjs` file existed in the audited candidate was incorrect. A recursive Git tree inspection of the exact PR #175 head found 45 `.cjs` migrations, no invalid filenames, and no duplicate numeric prefixes. The real checker weakness was its manually maintained command list, which could omit future files. The generated inventory checker now enumerates all migration files, syntax-checks each, and rejects every duplicate numeric prefix.

### 4. Scanner-attestation security blocker

The exact SQL in PR #175 shows:

- Migration 048 creates `rinovyx_transition_product_image_scan(...)` as SECURITY DEFINER, creates a NOLOGIN media executor owner role, then grants EXECUTE on the function to ordinary `infinyx_app`.
- Migration 049 creates `rinovyx_buyer_record_clean_receipt(...)` as SECURITY DEFINER, creates a NOLOGIN BYPASSRLS buyer executor owner role, and grants EXECUTE on the function to ordinary `infinyx_app`.
- The buyer clean-receipt function validates caller-supplied metadata and inserts the receipt with `upload_state='clean'` plus a `scan_clean` event. The SQL shown does not require a database-verifiable scanner attestation or an authenticated verifier identity.

Consequently, the application role can invoke the privileged function path without database proof that ClamAV actually scanned the exact object/digest. File scanning in the HTTP route is not sufficient as the database trust boundary. Do not activate either upload route. Remove ordinary app-role EXECUTE from the clean-transition/clean-receipt path and design a narrowly scoped verifier identity or signed, database-verifiable attestation bound to object key, digest, MIME, size, scanner version, freshness and replay protection. The runtime caller, role membership, secret delivery and negative PostgreSQL tests must be designed together; simply granting a NOLOGIN role to the app would not solve the boundary.

### 5. Neon disposable test branch inspection

A child branch named `rinovyx-migration-audit-20261210` was created under Neon project `rinovyx-test`, parent `rinovyx-migration-validation`, branch ID `br-small-art-bg4d3244`. It reached state `ready`.

Read-only inspection of database `rinovyx_test` found:
- PostgreSQL 17.12.
- `current_user = rinovyx_app`.
- No user tables in non-system schemas.
- No RINOVYX tables and no visible migration ledger.
- The role has `CREATEDB`, `CREATEROLE` and `BYPASSRLS` attributes (it is not a superuser).

This branch is currently an empty schema baseline, not a valid copy of the migration-validation schema. It cannot establish migration ordering, applied-history compatibility, RLS behavior, or least-privilege behavior. Its runtime role is also unsuitable as the sole role for validating tenant-app restrictions because it has BYPASSRLS. Use a dedicated database owner/migration role and separate least-privilege application, finance, buyer-capability and scanner-verifier roles in a disposable fixture. The test branch has not received DDL or data changes.

## Required reconciliation sequence

1. Freeze exact PR heads and bases for #173, #174, #175, #177, #180 and any OFG-02 executable implementation branch. Record the ancestry graph and determine which branches are intended to stack.
2. Rebase/rebuild the buyer checkout and media branch on the exact accepted predecessor; do not rely on the stale PR #175 base SHA.
3. Resolve migration 047 collision by assigning unique sequential identities only after the complete intended migration manifest is known. Preserve applied migration filenames and histories; if any prefix has been applied in a shared environment, use a forward-only correction rather than renaming it.
4. Inspect and integrate actual OFG-02 SQL, if it exists outside PR #177. Allocate its migrations in the same complete sequence.
5. Replace hand-maintained syntax-check commands with a deterministic full-directory manifest check, including the second 030 file and all new migrations.
6. Redesign scan transitions so ordinary tenant app credentials cannot assert a clean result. Add negative tests for direct EXECUTE, forged clean state, cross-tenant access, replayed attestations, scanner timeout/outage, and role membership escalation.
7. Build a fresh disposable PostgreSQL fixture from the reconciled exact candidate SHA, with separate roles and no production data. Capture pre/post migration ledger, schema, constraints, indexes, triggers, RLS policies and grants.
8. Run full migration-up from empty state, then a second idempotency/status check, PostgreSQL security matrix, and exact-head CI. Do not claim validation until all jobs finish on the same SHA.
9. Keep all PRs Draft and do not merge, deploy, enable uploads, enable buyer checkout, run financial operations or change production data without separate Founder authorization.

## Acceptance checklist

- [ ] One complete, deterministic migration manifest; no unresolved duplicate numeric prefixes.
- [ ] Exact PR ancestry reconciled; no unexplained ahead/behind divergence.
- [ ] Every migration file is syntax-checked.
- [ ] Fresh disposable PostgreSQL 17 database applies the full chain successfully.
- [ ] Actual migration ledger and schema diff are captured.
- [ ] RLS/FORCE RLS and grants pass tests under distinct real test roles.
- [ ] Tenant app cannot invoke scanner-only privileged transitions.
- [ ] Clean receipt cannot be recorded without a valid scanner attestation.
- [ ] Scanner outage/error remains quarantined and fail-closed.
- [ ] CI and PostgreSQL tests pass on the exact candidate SHA.
- [ ] No production migration, live financial operation, merge or deployment occurred.

**Disposition:** HOLD migration execution and integration until the above evidence is complete. Continue only on isolated branches and disposable test infrastructure.


## Follow-up change on this audit branch

- Added `scripts/check-migrations.mjs` to enumerate every `migrations/*.cjs` file, syntax-check each file, validate migration filename shape, and reject duplicate numeric prefixes except the two explicitly documented 030 files.
- Updated `package.json` so `db:migrate:check` invokes the generated inventory checker rather than a manually maintained list.
- Commits: `0d83b316f984a37c67895cadf47b9b4f95085de6` (checker) and `b40fa7633da497e0d8eb92aef812381364df8942` (script wiring).
- The checker has not yet been executed in this environment. No workflow run was returned for the current PR head; runtime/CI verification remains pending.
- This change detects the PR #180 / PR #175 047 collision once both migration files are present in the same candidate tree. It does not itself renumber migrations or reconcile PR ancestry.


## Correction and exact candidate manifest verification

A subsequent recursive Git tree inspection of PR #175's exact audited head SHA `07dac10fc03aa8f1d5b7829e9163a1d700cc6709` found exactly 45 migration `.cjs` files, all matching the expected three-digit naming convention, with **zero duplicate numeric prefixes**. The previously reported second `030_rinovyx_lead_conversion_tracking.cjs` file was not present and that statement in the initial audit was erroneous.

The 047 conflict is an integration conflict between two separate PR lines: buyer capability status in the buyer-checkout lineage and subscription billing foundation in PR #180. It is not a duplicate in the PR #175 candidate tree as currently inspected. It must be resolved before those two lines are combined, not by renaming an already-existing migration in the current buyer-checkout candidate.

The migration checker was tightened to reject every duplicate prefix, without a special-case exception for 030. It still has not been executed against a checked-out repository in this session; its syntax and runtime results remain pending. The exact candidate inventory was inspected through GitHub's recursive Git tree API, not by executing migrations.


## Additional correction: existing syntax-check list coverage

A direct comparison of the original `package.json` `db:migrate:check` command at candidate SHA `07dac10fc03aa8f1d5b7829e9163a1d700cc6709` against the recursive Git tree found 45 migration files, 45 explicit syntax-check entries, zero uncovered files and zero stale entries. The earlier implication that the existing command omitted a migration was incorrect. The new generated checker is retained only as a future-proof maintenance improvement and duplicate-prefix guard; its own runtime execution remains pending.

## PR #180 integration status

The exact PR #180 head tree contains `migrations/047_rinovyx_subscription_billing_foundation.cjs`. The buyer-checkout candidate tree contains `migrations/047_rinovyx_buyer_capability_status.cjs`. PR #180 currently targets a separate revenue-architecture base and is reported non-mergeable. This confirms a cross-branch prefix collision to resolve before stacking/combining those PR lines; it does not establish that either PR's migration is already applied in a shared database.


## Fresh cross-branch inventory correction — 2026-12-10

A fresh recursive Git-tree inspection was performed against the current named branch refs. This section supersedes any implication above that the second `030` exists in the buyer/media candidate. It does not.

| Exact branch ref | Tree SHA | Migration count | Duplicate numeric prefixes |
|---|---|---:|---|
| `feat/rinovyx-product-image-upload` | `07dac10fc03aa8f1d5b7829e9163a1d700cc6709` | 50 | none |
| `feature/rinovyx-hybrid-revenue-architecture` | `c7f6ab093f926425d10f1df61841e370bb15dc75` | 44 | `030` (2 files) |
| `feature/rinovyx-v0.1-product-completion` | `4bdc889671ea50de7f52c44bdd6e1557e67e37e3` | 44 | `030` (2 files) |
| `feature/rinovyx-ofg-02-calculation-engine` | `69a69fc1159db6124017a46d76ac8e0943589101` | 47 | `030` (2 files) |
| `feature/rinovyx-zarinpal-subscription-verification-adapter` | `f2ba7e3360e1b822ac6e84df674579c3eabe4926` | 45 | `030` (2 files) |
| `audit/rinovyx-migration-reconciliation-20261210` | `55e9776a10ecf77c85826910a9b1d72e3a15a048` | 45 | none |

The duplicate `030` files are `030_rinovyx_daily_settlement_ledger.cjs` and `030_rinovyx_lead_conversion_tracking.cjs`. They are present together in the revenue-architecture and OFG-02 implementation trees, and remain present in the subscription-adapter branch. The earlier correction that said the second 030 was absent from the buyer/media candidate remains correct; the broader revenue/OFG branches independently do contain the duplicate.

The OFG-02 implementation branch is real and contains three executable migrations:
- `047_rinovyx_order_financial_snapshots.cjs`
- `048_rinovyx_order_financial_evidence.cjs`
- `049_rinovyx_order_financial_consumer_provenance.cjs`

This changes the earlier PR #177-only conclusion: PR #177 is design-only, but the separate branch `feature/rinovyx-ofg-02-calculation-engine` contains implementation SQL. It is 467 commits ahead of `feature/rinovyx-v0.1-product-completion` with no commits behind, while it is 140 ahead and 10 behind the hybrid-revenue branch. The latter comparison is divergent and is not a safe integration base.

Cross-line collisions now evidenced:
- Prefix `030`: duplicate within the revenue/OFG implementation line itself.
- Prefix `047`: buyer capability status (buyer/media line), subscription billing (PR #180 line), and order financial snapshots (OFG-02 implementation line).
- Prefix `048`: product images (buyer/media line) and order financial evidence (OFG-02 implementation line).
- Prefix `049`: buyer receipt upload (buyer/media line) and order financial consumer provenance (OFG-02 implementation line).

The migration checker in this audit branch rejects every duplicate numeric prefix; it does not exempt 030. It is currently only committed on the audit branch, whose PR #183 targets the buyer/media branch. It will only detect cross-line collisions after those migration files are present together in one candidate tree. The GitHub check-run query for the exact audit head returned one completed Cloudflare Workers build with conclusion `failure`; no Node/PostgreSQL CI result was returned by that query. The checker has not been executed in a checked-out runtime during this audit.

## Updated disposition

HOLD remains. Do not merge or execute any migration line. A single integration candidate must first be assembled from an explicitly approved ancestry graph, with every executable migration included, unique migration identities, and a documented dependency order. Preserve any migration already applied in a shared environment; use forward-only corrections where history requires them. Then run the generated checker and a complete fresh PostgreSQL 17 migration/security suite on that exact candidate SHA.


## Migration dependency graph — source-level inspection — 2026-12-10

The following dependency edges were derived by reading the actual migration SQL on the named branch refs. They describe object prerequisites, not proof that any migration has been applied. The graph is intentionally conservative: it records direct table/function dependencies visible in the reviewed files and does not assume that separate branch histories are interchangeable.

### Buyer checkout and media line

`feat/rinovyx-product-image-upload` currently has this local sequence:

1. `046_rinovyx_buyer_checkout_payment_evidence.cjs` creates seller payment instructions, buyer disclosure versions, and buyer checkout records. It depends on the existing `tenants`, `users`, and `orders` tables, plus the disclosure table it creates before checkout rows. It also adds buyer checkout indexes, RLS/policies, and supporting functions.
2. `047_rinovyx_buyer_capability_status.cjs` creates `rinovyx_buyer_checkout_status(bytea)`, which reads the checkout and payment-instruction tables from 046. It therefore cannot precede 046.
3. `048_rinovyx_product_images.cjs` creates product-image metadata and references existing `users` and `products(tenant_id, product_id)`. It is logically independent of buyer receipt review, but shares the same numeric prefix as OFG-02 migration 048.
4. `049_rinovyx_buyer_receipt_upload.cjs` depends on buyer checkout and payment-instruction structures from 046, the capability-status function from 047 (it changes its owner), and buyer receipt/review-event structures established in this migration. It creates a NOLOGIN BYPASSRLS buyer executor role and a SECURITY DEFINER clean-receipt path. The later PR #184 security correction must be evaluated with this exact ownership/grant state; migration 051 revokes app EXECUTE but does not, by itself, replace the BYPASSRLS owner model.
5. `050_rinovyx_buyer_receipt_finance_review.cjs` depends on the receipt/review-event tables and buyer executor role created by 049, and updates the buyer status function to include receipt-review state. It also uses platform finance authorization structures established earlier in the common migration lineage.

The buyer/media branch's 048 product-image migration is not a prerequisite for buyer receipt finance review merely because it is numerically between 047 and 049. The source-level dependency is that 049/050 build on the 046 checkout foundation and receipt objects; the image metadata line is a separate feature branch concern.

### OFG-02 financial line

`feature/rinovyx-ofg-02-calculation-engine` has these direct dependencies:

- `041_rinovyx_order_payment_receipts.cjs` creates immutable order-payment receipt evidence and references the existing `orders` and `users` tables.
- `047_rinovyx_order_financial_snapshots.cjs` creates one immutable financial snapshot per order and references `orders(tenant_id, order_id)`. It also validates that the snapshot matches the draft order's existing totals and currency.
- `048_rinovyx_order_financial_evidence.cjs` alters `order_items` and the snapshot table from 047, then creates item allocations, discount evaluations, and discount allocations. It therefore requires both the pre-existing `order_items` table and OFG-02 snapshot 047.
- `049_rinovyx_order_financial_consumer_provenance.cjs` alters `rinovyx_order_payment_receipts` from 041 and `rinovyx_commission_assessments` from the earlier revenue lineage, adds foreign keys to the snapshot table from 047, and validates allocation/evidence completeness introduced in 048. Its effective prerequisites are therefore 041, the relevant commission-assessment foundation, and OFG-02 047 plus 048.

This gives the core OFG-02 chain: `047 snapshot → 048 item/discount evidence → 049 receipt and commission consumer provenance`. Migration 047 additionally requires the existing order foundation; 048 requires the existing order-item foundation; 049 requires both the payment-receipt and commission-assessment foundations. Numeric ordering alone does not establish those prerequisites if the branches are combined without their common ancestors.

### Subscription billing line

PR #180's `047_rinovyx_subscription_billing_foundation.cjs` creates subscription, invoice, payment-attempt, and payment-event tables. Its direct external prerequisite visible in the reviewed SQL is `public.tenants`; the other foreign keys are internal to the tables created in the same migration. It is functionally separate from the buyer capability and OFG-02 snapshot migrations, but the same prefix 047 means all three cannot coexist in a single migration directory unchanged.

### Confirmed collision and integration consequences

The reviewed SQL confirms that the cross-line prefix collisions are not merely filename differences:

| Prefix | Buyer/media line | OFG-02 line | Subscription line |
|---|---|---|---|
| 047 | Buyer checkout capability function | Order financial snapshots | Subscription billing foundation |
| 048 | Product image metadata and scan transition | Order financial item/discount evidence | — |
| 049 | Buyer receipt upload and clean-receipt registration | Financial receipt/commission provenance | — |

The revenue/OFG line also contains two distinct 030 files in the same tree: daily settlement ledger and lead-conversion tracking. The generated checker correctly rejects this duplicate; it cannot be made green by treating 030 as a permitted exception.

### Safe assembly order — not an authorization to renumber

A candidate integration plan must first choose one exact shared ancestor and include its complete prior migrations. At the feature level, the dependency constraints are:

- Buyer checkout: 046 before 047 capability status; 046/047 before 049 receipt upload; 049 before 050 finance review.
- Product images: existing users/products foundation before image metadata 048; trusted scan-transition remediation must be applied only after its identity/grant model is settled.
- OFG-02: existing orders/order-items/commission foundations before financial snapshots 047; 047 before evidence 048; 041 plus 047/048 before consumer provenance 049.
- Subscription billing: tenants foundation before its billing 047.
- All migration identities must be globally unique in the assembled directory, including both 030 files and the 047/048/049 cross-line collisions.

Do not mechanically concatenate these feature-local sequences or assign new prefixes yet. The exact branch ancestry is still divergent, the applied migration ledger for any shared environment is unknown, and the audit branch is not a complete integration candidate. Preserve any already-applied filename; where history has been applied, use a reviewed forward-only corrective migration rather than renaming it.

### Current PR #183 observation

At this inspection, PR #183 remains open and Draft, with head `5018ce14c24dddf3a4d3e8332923fd34274f2f86`. GitHub currently reports `mergeable=true` (this differs from the earlier cached observation), but no pull-request workflow run was returned for this exact head SHA. Mergeability is not validation and does not change the HOLD disposition. No migration was executed, and no database, merge, or deployment action was performed.


## Exact branch ancestry reconciliation — fresh ref resolution — 2026-12-10

The current branch refs were resolved directly to commit SHAs, then compared by commit ancestry. This clarifies the stale-base condition more precisely than comparing PR metadata alone.

| Branch | Current resolved SHA |
|---|---|
| `feat/rinovyx-product-taxonomy` | `ee3f5ca4fc89146af3f8f5f035e3d4bc5750ae07` |
| `feat/rinovyx-buyer-checkout-payments` | `4b42cd613c59662be856e33e2552d3b369a2d567` |
| `feat/rinovyx-product-image-upload` | `07dac10fc03aa8f1d5b7829e9163a1d700cc6709` |
| `feature/rinovyx-v0.1-product-completion` | `4bdc889671ea50de7f52c44bdd6e1557e67e37e3` |
| `feature/rinovyx-hybrid-revenue-architecture` | `c7f6ab093f926425d10f1df61841e370bb15dc75` |
| `feature/rinovyx-ofg-02-calculation-engine` | `69a69fc1159db6124017a46d76ac8e0943589101` |
| `feature/rinovyx-zarinpal-subscription-verification-adapter` | `f2ba7e3360e1b822ac6e84df674579c3eabe4926` |
| `audit/rinovyx-migration-reconciliation-20261210` | `654e4555e86fe267420fc973298215efa492353a` |

### Confirmed ancestry edges

- PR #174 head `4b42cd613c59662be856e33e2552d3b369a2d567` is the current tip of `feat/rinovyx-buyer-checkout-payments`.
- PR #175's recorded base SHA is `0c61a57bc3510816fc2f160342d2574193685806`, not the current tip of its base branch. The current base branch has advanced 44 commits beyond that SHA.
- The PR #175 head `07dac10fc03aa8f1d5b7829e9163a1d700cc6709` is 133 commits ahead of the recorded base SHA and has no commits behind that recorded SHA. Therefore the image-upload branch is a clean descendant of the old base snapshot, but it is 44 commits behind the current PR #174 head. This is a stale stacked-PR base, not a true divergence at the recorded base.
- PR #180 head `f2ba7e3360e1b822ac6e84df674579c3eabe4926` is exactly 30 commits ahead of its recorded hybrid-revenue base SHA `20308264fb8ca147a83486da6d25277b67d607c2`, with zero commits behind that recorded base.
- OFG-02 head `69a69fc1159db6124017a46d76ac8e0943589101` is exactly 467 commits ahead of `feature/rinovyx-v0.1-product-completion` SHA `4bdc889671ea50de7f52c44bdd6e1557e67e37e3`, with zero commits behind that base.
- OFG-02 compared with the current hybrid-revenue branch is divergent: 140 commits ahead and 10 behind, with merge base `20308264fb8ca147a83486da6d25277b67d607c2`. It must not be treated as a simple fast-forward or safe rebase target.
- PR #183's audit branch remains a documentation/checker branch based on the current image-upload candidate SHA; PR #184 is a separate scanner-containment branch also based on that same candidate SHA. Neither makes the image-upload branch inherit the current PR #174 tip automatically.

### Integration decision from ancestry evidence

1. The buyer checkout predecessor is PR #174 head `4b42cd6...`; PR #175 must be reconciled against that newer tip before integration. Because the branch has moved 44 commits, do not blindly update the PR base or rebase until the full source diff and migration ledger impact are reviewed.
2. PR #184 and PR #183 both currently target the image-upload candidate, not the updated buyer-checkout predecessor. Their base must be considered stale together with PR #175; no one PR's green checks can validate the combined candidate.
3. PR #180 is a linear child of its recorded base, but the base branch itself and OFG-02 are separate feature lines. Preserve the PR #180 ancestry and do not merge the ZarinPal line independently of the full subscription/financial dependency and privilege review.
4. The OFG-02 implementation branch is linear from its stated V0.1 product-completion base but diverges from hybrid revenue. It needs an explicitly selected integration ancestor and review of all 467 commits, not an automatic merge.
5. These comparisons do not establish which migration files have been applied to any shared database. The migration ledger remains unknown. No prefix renumbering, rebase, force-push, migration execution, merge or deployment is authorized by this audit.

**Disposition:** The next safe operation is a read-only diff review of the 44 commits on the current buyer-checkout predecessor and the 133-commit image-upload line, followed by a file-level conflict and migration-history map. Do not rewrite branch history as a shortcut.


## Buyer predecessor vs image-upload candidate — file-level overlap review — 2026-12-10

The 44-commit current buyer-checkout predecessor delta and the 133-commit image-upload candidate delta were compared from their common ancestor `0c61a57bc3510816fc2f160342d2574193685806`. The current buyer predecessor changes 23 files from that ancestor; the image-upload line changes 44. Twenty-two paths overlap.

Blob SHA comparison of those 22 paths found **13 byte-identical files and 9 different files**. The nine differences were then inspected at source level:

| Different path | Observed difference | Reconciliation requirement |
|---|---|---|
| `.github/workflows/ci.yml` | Image-upload branch adds its branch to workflow push filters; buyer predecessor contains the buyer-checkout branch filter. | Preserve both branch filters; inspect pull-request target filters separately before finalizing. |
| `.github/workflows/rinovyx-browser-e2e.yml` | Image-upload branch adds the image-upload branch filter; buyer predecessor has the buyer-checkout branch filter. | Preserve both branch filters and ensure the intended base targets remain covered. |
| `package.json` | Image-upload branch extends `db:migrate:check` to syntax-check migrations 048–050; buyer predecessor's list ends at 047. | Combine the complete list with the generated inventory checker only after the candidate migration directory is assembled; do not lose either validation behavior. |
| `public/help.html` | Copy differences in the local sales-assistant description and plan-capacity explanation. Image branch removes a sentence instructing users to act only when official prices/terms are displayed. | Reconcile against current Founder-approved plan copy and retain the explicit non-purchasable/official-terms warning. |
| `src/api/platform-finance-router.ts` | Image branch adds buyer-receipt queue/content and verify/reject endpoints; it also adds MFA step-up to buyer-payment read permission. | Review together with migration 049/050 grants, storage access, receipt verifier fail-closed boundary and finance permissions. |
| `src/api/rinovyx-store-router.ts` | Image branch adds product-image metadata to store product responses, selecting only `scan_status='clean'` and non-archived images. | Keep the clean-only filter; validate response schema and RLS/tenant scope against the final image migration. |
| `test/api/platform-finance-router.test.ts` | Image branch adds a substantial set of tests for buyer receipt routes and stream/content behavior. | Preserve and run these tests with the reconciled router and storage dependencies. |
| `test/api/rinovyx-authenticated-router.test.ts` | Image branch adds buyer receipt and product-image routes to route-registration coverage. | Keep route coverage aligned with the final mounted API surface. |
| `test/security/postgres-rls.integration.test.ts` | Image branch adds a PostgreSQL assertion for the partial unique index required for idempotent clean-receipt recording. | Retain the test, but it is not sufficient proof of scanner attestation or least-privilege completion. |

### The 13 identical overlapping paths

The following files have identical blob SHAs on both current branch tips: buyer checkout disclosure documentation, buyer receipt submission documentation, migrations 042, 044, 045 and 046, `src/api/rinovyx-commission-router.ts`, `src/api/rinovyx-suspension-router.ts`, `src/core/rinovyx-commission-basis.ts`, and the app, suspension, commission-basis and marketing PostgreSQL tests. This includes the full 046 buyer-checkout foundation: it is the same exact file on both branch tips, not two competing versions.

### Migration-specific conclusion

The stale ancestry is not evidence of a direct SQL-content conflict in migrations 042/044/045/046: their blobs match exactly at the current buyer predecessor and image-upload tips. The image-upload line adds migrations 048, 049 and 050; its 047 buyer capability migration is part of the image line but was not a path overlap with the predecessor delta. The separate OFG-02 and subscription 047/048/049 collisions remain unresolved and are independent of this 22-file overlap review.

The image branch's 049 receipt upload and 050 finance-review code still need to be assessed against PR #184's containment patch and the trusted-verifier design. A clean-only product image read filter does not establish that a trusted scanner actually performed the scan; that trust boundary remains fail-closed and uploads remain disabled pending a dedicated verifier.

### Candidate assembly guidance

A future candidate should be rebuilt from the current buyer predecessor and carry forward the image branch's receipt/image implementation, while explicitly resolving the nine differing paths. The source comparison shows which content can be retained unchanged and which needs a deliberate merge; it does not perform that merge. Do not rebase, force-push, change PR bases, renumber migrations, merge, or deploy as part of this audit. No database migration or PostgreSQL test was executed.


## PR #184 exact-head security containment review — 2026-12-10

### Exact-head verification

- PR #184 current head: `dd8b0d803a822688a9df094ee87e605e94e22116`.
- Exact-head GitHub Actions CI run `48617356419`: completed successfully.
- All 9 jobs passed: Dependency Security Audit; Ubuntu Node 22/24; PostgreSQL RLS Integration; Windows Node 22/24; macOS Node 22/24; Keycloak OIDC and PostgreSQL BFF Interoperability.
- This is source/CI verification of the containment patch only. No Browser E2E run was returned for this exact head in the queried pull-request event.
- PR #184 remains open, Draft, unmerged, and GitHub currently reports mergeable=true. It targets `feat/rinovyx-product-image-upload` at `07dac10fc03aa8f1d5b7829e9163a1d700cc6709`.

### Source-level security findings confirmed

1. Migration 051 revokes EXECUTE on both SECURITY DEFINER clean-state transition functions from PUBLIC and `infinyx_app`, checks effective EXECUTE privilege, and intentionally grants no replacement verifier role.
2. The buyer receipt HTTP route validates the capability syntax/hash path but returns HTTP 503 `receipt_capability_redesign_required`; it does not store receipt bytes, invoke a processor, or pass token/hash to a worker.
3. The product-image route returns HTTP 503 before accepting/storing upload bytes when no trusted processor is injected. If configured, it hands the processor only the opaque `imageId`, not caller-supplied tenant/object key/digest/MIME/size.
4. The trusted processor interface explicitly requires a separate process/database identity that resolves the immutable upload row, reopens quarantine storage, independently hashes/scans the exact bytes, persists attestation and performs the trusted transition.
5. The implementation-status document confirms this is containment, not a deployed verifier. It prohibits dummy processors and re-granting ordinary-app EXECUTE.

### Remaining security blockers are not cleared by CI

- There is no scanner/verifier worker, authenticated verifier LOGIN role, signed/one-use attestation ingestion or completion implementation in this PR.
- Migration 049's buyer executor remains NOLOGIN BYPASSRLS and owns buyer checkout status/receipt functions. Migration 051 revokes app EXECUTE but does not replace this broad function-owner model.
- The product-image transition function still requires a dedicated authenticated verifier entry point and immutable evidence binding; revoking app EXECUTE alone leaves uploads disabled rather than completing the trust chain.
- Receipt upload remains disabled until database-side capability reservation and verifier completion are redesigned. The raw bearer capability/hash must not reach the verifier.
- Therefore the correct security state is **fail-closed / feature unavailable**, not “scanner ready” or “uploads secure for activation.”

### Integration consequence

PR #184 is a useful isolated containment patch, but it is based on the same stale image-upload tip as PR #175. Its successful CI does not validate a future candidate rebuilt on the current buyer-checkout predecessor, nor does it validate OFG-02/subscription migration reconciliation. Preserve its fail-closed changes when assembling a future candidate; do not merge it independently or activate uploads.

### PR #183 audit status at this poll

- PR #183 head is `fc082f18f56d1693f9dacc2023306c69961e0f52`; open and Draft.
- GitHub currently reports mergeable=true, but no pull-request workflow run was returned for this exact head.
- Its report branch remains documentation/checker-only. No migration execution, database change, merge, rebase, force-push or deployment was performed.


## PR #175 finance/API and buyer receipt SQL deep review — 2026-12-10

### Finance receipt queue and evidence delivery

- `platform_list_buyer_payment_receipts` requires an active platform staff account, active user account, the explicit `platform.finance.buyer.payment.read` permission, and a matching `app.user_id`. Its result is limited to receipts with `upload_state='clean'` and review state `submitted|under_review`, capped at 500, and queue reads are written to the privileged audit log.
- `platform_get_buyer_receipt_content_ref` also restricts content references to clean receipts. The HTTP route requires fresh finance MFA, uses a private no-store attachment, `nosniff`, and a sandbox CSP. The storage read is through the private media store.
- Verify/reject endpoints require their specific finance permissions and fresh MFA; rejection requires a bounded reason. The SQL review function rejects same-tenant reviewer conflicts and only reviews clean receipts.
- This is a sound access-control boundary for the finance review console, but it does not repair the receipt ingestion/scan trust flaw described below.

### Critical receipt-ingestion flaw confirmed in migration 049

- The SECURITY DEFINER function `rinovyx_buyer_record_clean_receipt` accepts caller-supplied object key, digest, MIME and byte size, then inserts `upload_state='clean'` and `review_state='submitted'` directly (migration 049 lines 92–99).
- In the same transaction it appends a `scan_clean` review event (lines 115–122), without a database-verifiable scanner attestation or proof that the exact immutable object was reopened and scanned.
- The function is owned by `infinyx_rinovyx_buyer_executor`, a NOLOGIN BYPASSRLS role; migration 049 grants EXECUTE to `infinyx_app`. Migration 051 revokes that ordinary-app path, which contains the immediate API bypass, but it does not replace the privileged function or owner model.
- Migration 050 correctly limits the finance queue and review/content access to `upload_state='clean'`; because the legacy ingestion function can forge that state, the queue's filter is not itself proof of a completed scan.
- PR #184 deliberately disables buyer receipt uploads rather than pretending this is fixed. Preserve that fail-closed behavior. Do not restore EXECUTE, do not call the legacy function from any new worker, and do not enable finance queue records from untrusted clean-state rows.
- Required redesign remains: capability reservation creates only a quarantined row; a separate authenticated verifier reopens and scans the exact object; one-use attestation validation and the clean transition happen atomically; the buyer executor's BYPASSRLS dependency is removed only after an RLS-safe capability/status replacement is tested.

### Seller image read path

- The seller store router exposes image metadata and private content only when `scan_status='clean'` and `archived_at IS NULL`, with tenant/product scoping.
- This is an appropriate read filter but depends on the integrity of the database clean-state transition. PR #184 revokes ordinary app EXECUTE and disables image upload when the trusted processor is absent; the verifier implementation remains a hard prerequisite.

### Help-center policy mismatch — must not silently propagate

- The current PR #175 `public/help.html` says Free capacity is 3 products, Professional is 31–100, Commercial 101–300, Enterprise 301–1,000 and introduces a Special tier. Those ranges do not match the latest Founder-approved plan schedule recorded for this audit: Base 4–30, Professional 31–150, Commercial 151–500, Enterprise 501–2,000 with negotiated pricing.
- Historical note (superseded by the Founder decision recorded below): an earlier product-upload note said 20 active Free products. Founder subsequently confirmed Free = maximum 3 simultaneously active products per store. The 20-product note is obsolete and must not be treated as a live policy. The PR help page must retain the canonical 3-product limit.
- The PR help copy also removes the warning that only officially displayed prices/terms should be relied on. Restore an explicit “only terms and prices officially displayed in the active panel are purchasable” safeguard when the policy text is reconciled.
- The zero buyer shipping policy and the no-external-AI draft-assistant wording are consistent with the current V0.1 constraints, but these do not cure the plan-capacity mismatch.

### Current disposition

- No runtime files or migrations were changed by this review.
- PR #175 remains Draft and unsuitable for merge as-is due to migration collisions, stale ancestry, receipt clean-state trust flaw, and the unresolved customer-facing plan-capacity mismatch.
- PR #184 remains the fail-closed containment line; successful CI does not authorize enabling receipt/image upload or merging either stack.


## CI trigger and exact-head correction — 2026-12-10

A follow-up read of the raw GitHub Actions run records and workflow trigger filters refines the verification claims:

- PR #175 head `07dac10fc03aa8f1d5b7829e9163a1d700cc6709`: CI run `48557875586` was triggered by **push**, not pull_request, and is now completed with overall conclusion `failure` because `verify (macos-latest, 24)` was **cancelled**. The other 8 jobs succeeded, including PostgreSQL RLS, Keycloak interoperability, dependency audit and Ubuntu/Windows Node 22/24 plus macOS Node 22. Do not describe this exact-head CI as passed.
- PR #175 Browser E2E run `48557875610` was also triggered by **push**, not pull_request, and succeeded.
- The earlier PR #175 run `48543004489` with all 9 jobs passed was on older head `5e43574f687e6316b242ee1476aa6a8e8df19432`, not the current PR head. It is not a substitute for exact-head verification.
- PR #175's workflow files include its branches under `push.branches`, but its `pull_request.branches` filters do not include its actual base branch `feat/rinovyx-buyer-checkout-payments`. Therefore the PR itself did not receive those workflow runs from a pull_request event; the branch-push runs were the evidence.
- PR #184 adds `feat/rinovyx-product-image-upload` to the CI `pull_request.branches` filter, and its CI run `48617356419` is a true **pull_request** event for PR #184. All 9 jobs passed on exact head `dd8b0d803a822688a9df094ee87e605e94e22116`.
- The Browser E2E workflow in PR #175 still lists the image-upload branch only under `push.branches`; its `pull_request.branches` list does not include that PR #184 base. No Browser E2E run was found for PR #184's exact head. The successful PR #175 Browser E2E push run is on the prior image-upload head, not PR #184's scanner-containment head.

### Verification status after correction

- PR #184: exact-head CI PASS (9/9); Browser E2E on exact PR head: not demonstrated.
- PR #175: exact-head Browser E2E PASS (push event); exact-head CI incomplete/failed due one cancelled matrix job; pull_request-event CI not demonstrated.
- Do not use older-head CI successes or push-triggered runs as evidence that the current PR head passed the full pull-request workflow matrix.


## PR #184 workflow coverage follow-up — 2026-12-10

- Added `feat/rinovyx-product-image-upload` to the Browser E2E workflow's `pull_request.branches` filter in PR #184's branch. This is workflow-only; no application code or migration changed.
- New PR #184 head: `df3494076f6951df60bb5ccc59e9a83ee96f51b3`.
- PR #184 remains open and Draft; GitHub currently reports mergeable=true against base `07dac10fc03aa8f1d5b7829e9163a1d700cc6709`.
- New exact-head Browser E2E pull_request run `48624270404`: in progress at the latest poll.
- New exact-head CI pull_request run `48624270335`: queued/in progress at the latest poll; PostgreSQL RLS and dependency audit jobs have passed; Ubuntu Node 22/24 and Windows Node 24 have passed; Windows Node 22, Keycloak interoperability and both macOS jobs were still running/queued.
- A separate CI push run `48624255401` was also queued. Do not claim full CI or Browser E2E success until the pull_request runs complete.
- The workflow filter correction does not resolve PR #175's own stale base/trigger coverage, migration collisions, plan-capacity copy mismatch or receipt verifier blockers.


## Migration checker scope review — 2026-12-10

- PR #183's `scripts/check-migrations.mjs` correctly checks syntax for every migration file present in the current checkout and rejects duplicate three-digit prefixes within that one directory.
- It does **not** inspect other branches, PR bases, migration history already applied to a database, or semantic dependency ordering. It therefore cannot detect the cross-branch 047/048/049 collisions by itself.
- Keep this script as a local/integrated-tree guard, but retain the separate branch-lineage reconciliation and applied-ledger check as mandatory pre-integration gates. A green `db:migrate:check` on any one branch is not proof that the full RINOVYX migration set is globally collision-free.
- PR #183 currently compares as 19 commits ahead and 0 behind its image-upload base, with only documentation, the migration syntax checker and its package script in the diff. GitHub PR metadata still reports mergeable=false at this poll; no merge was attempted.


## Runtime wiring confirmation — PR #184 fail-closed state — 2026-12-10

- `src/server.ts` constructs the private filesystem store and ClamAV scanner when the media root is configured, then assigns only `{ store, scanner }` to `productMedia`.
- It does not construct or inject `trustedProcessor`. The API dependency contract marks that field optional and says to omit it until a separately authenticated verifier is configured.
- Consequently, even if a private volume and healthy ClamAV endpoint are configured, the product-image upload route returns HTTP 503 `product_image_trusted_scanner_unavailable` before it stores bytes. The ordinary ClamAV scanner alone cannot enable the route.
- The buyer receipt route is unconditionally disabled with HTTP 503 until capability reservation is redesigned, irrespective of media storage or verifier injection.
- This verifies the intended fail-closed runtime wiring in the reviewed branch; it does not mean migration 051 has been applied anywhere or that a verifier exists.


## Full stacked-PR ancestry refresh — 2026-12-10

Fresh compare-endpoint results for the current branch refs:

| PR | Base branch | Head branch | Ahead | Behind | Merge base |
|---|---|---|---:|---:|---|
| #173 | `feat/rinovyx-free-product-capacity` | `feat/rinovyx-product-taxonomy` | 75 | 8 | `e0b71b3332acb28109f99e21474330b8dbe31935` |
| #174 | `feat/rinovyx-product-taxonomy` | `feat/rinovyx-buyer-checkout-payments` | 95 | 36 | `7d858e57b8bbc28c593476ced35dc748f3aa8e48` |
| #175 | `feat/rinovyx-buyer-checkout-payments` | `feat/rinovyx-product-image-upload` | 133 | 44 | `0c61a57bc3510816fc2f160342d2574193685806` |
| #180 | `feature/rinovyx-hybrid-revenue-architecture` | `feature/rinovyx-zarinpal-subscription-verification-adapter` | 30 | 10 | `20308264fb8ca147a83486da6d25277b67d607c2` |

- All four feature stacks are diverged, not simple fast-forward descendants of their currently named base refs.
- PR metadata for #173, #174, #175 and #180 currently reports `mergeable=false`; all remain open and Draft.
- Do not merge these PRs independently, change their bases, force-push, or rebase automatically. Their changes need one deliberate integration candidate with the product/policy decisions and global migration order reconciled first.
- PR #183 (audit-only) and PR #184 (security containment) currently compare as ahead-only from their stated image-upload base; both remain Draft and unmerged.


## Latest PR #184 workflow result — 2026-12-10

- Exact-head Browser E2E pull_request run `48624270404` on `df3494076f6951df60bb5ccc59e9a83ee96f51b3`: **SUCCESS**.
- Exact-head CI pull_request run `48624270335`: PostgreSQL RLS, Keycloak OIDC/BFF, dependency audit, Ubuntu Node 22/24 and Windows Node 22/24 have passed (7 jobs). macOS Node 22 and Node 24 remain queued; overall workflow remains queued with no final conclusion. Do not call CI fully green.
- PR #184 remains open, Draft, unmerged, and currently mergeable=true. Draft status is intentional because no trusted verifier service exists and uploads remain disabled.
- PR #183 audit branch latest head is `085ecc2f82e6f451157b7c5bba137dfb5b2050bb`; its report blob was fetched and the new ancestry section verified. PR #183 remains open and Draft.


## Subscription offer catalog and commission-policy reconciliation — 2026-12-10

### Subscription catalog is not the latest plan authority

- PR #180's `src/subscriptions/rinovyx-offer-catalog.ts` version `2026-12-10.2` currently declares Free 0–3, Base 4–30, Professional 31–100, Commercial 101–300, Enterprise 301–1,000 and Special 1,001+.
- Its own reconciliation document calls this catalog the approved source and supersedes earlier drafts, but the latest Founder-approved plan schedule available to this audit is different: Free up to 3; Base 4–30 at 448,500 toman; Professional 31–150 at 1,048,500; Commercial 151–500 at 2,235,000; Enterprise 501–2,000 with negotiated pricing. The Special tier is not in that latest schedule.
- Therefore the current catalog and PR #175 help page both contain stale upper-tier bands and an unapproved Special tier. They must not be copied into customer-facing copy or a published entitlement set. The plan catalog needs a new Founder-confirmed version before billing publication.
- Historical note (superseded): an earlier product-upload rule recorded 20 simultaneously active products in Free. Founder later explicitly resolved this conflict in favor of Free = 3 active products; the 20-product note is obsolete. Migration 042's existing 3-product enforcement is consistent with the confirmed policy.
- The catalog correctly marks every offer as draft, non-purchasable, and with zero trial days. Preserve this hard gate. The ZarinPal adapter has no mounted checkout/callback route, no live credentials, no invoice issuance, and no subscription activation path in this branch; no provider payment or live collection was performed.

### Commission taxonomy and rate enforcement

- Migration 043 defines separate taxonomy buckets including `jewelry-accessories` (label includes decorative products), `home-kitchen-decor`, `building-decoration`, and `home-appliances`.
- Migration 044 seeds only eight explicit rates: apparel 7%; jewelry/accessories 7%; handicrafts/art 7%; beauty/personal care 6%; home/kitchen/decor 6%; toys/kids 6%; books/stationery 6%; food/grocery 5%. Other taxonomy categories intentionally have no rate and must fail closed.
- This structure can distinguish decorative accessories (7%) from home/kitchen decor (6%), but the user-facing category wording must make that distinction explicit. `building-decoration`, `home-appliances`, tools/equipment/parts and other unpriced categories remain unpriced until separately approved.
- The help page's displayed rates omit some subcategory wording from the approved taxonomy (including explicit cultural products) and should be reconciled from one canonical policy source rather than manually edited in multiple places.

### Subscription adapter boundary

- The ZarinPal client uses exact whole-Rial integer amounts and HTTPS callback validation; the verifier compares browser callback authority to a persisted expected authority and verifies the persisted invoice amount server-side.
- The adapter deliberately returns an already-verified payment as reconciliation-required rather than treating it as a fresh activation. This is a good fail-closed behavior.
- The adapter remains a library boundary only: no authenticated checkout/callback routes, invoice issuance, atomic subscription activation handoff, refund/reversal/reconciliation worker, provider credentials or live integration are implemented. Migration 047 is code-only in this branch and must not be applied before global migration numbering and legal/accounting gates are reconciled.


## Founder decision recorded — Free capacity and canonical offer bands — 2026-12-10

Founder explicitly resolved the Free-capacity conflict: **Free = maximum 3 simultaneously active products per store**. The earlier 20-active-product note is superseded and must not be used for entitlement logic, help copy or future plans. Migration 042 already enforces the 3-product Free cap; no migration change is needed for this decision.

The canonical V0.1 monthly schedule is now:
- Free: 0–3 active products, free.
- Base: 4–30, 448,500 toman/month.
- Professional: 31–150, 1,048,500 toman/month.
- Commercial: 151–500, 2,235,000 toman/month.
- Enterprise: 501–2,000, individually quoted.
- No separate Special tier in the approved schedule.

The isolated PR #180 subscription catalog and its boundary tests were updated to version `2026-12-10.3` to match these bands, removing the unapproved Special tier. PR #175 public help capacity text was updated to the same schedule and versioned 1.2. All offers remain draft/non-purchasable; this correction does not enable billing or entitlements.

This resolves the Free-capacity policy conflict. It does **not** resolve the independent migration numbering/ancestry collisions or authorize merging either feature stack.


## Customer-facing commission wording correction — 2026-12-10

The same public help page also described commission as based on the merchandise amount received after store discount. That contradicted the Founder-approved rule that store discounts do not reduce RINOVYX commission. PR #175 `public/help.html` is now corrected: commission is calculated from the recorded selling price before store discount; separately stated tax, shipping and other non-merchandise charges are excluded. Category wording now distinguishes decorative accessories (7%) from home/kitchen/home decor (6%) and explicitly includes cultural products in the 6% books/stationery group. No commission engine or financial records were changed.

### Verification state of policy-copy/catalog edits

- PR #175 latest help-page head: `d1abc9683d11e0a9cec1788b559248d9b1316580`. CI run `48625269515` was pending with no jobs assigned at the last poll; no pass is claimed.
- PR #180 latest catalog/test/docs head: `c28047939518589f974fc49dbaf7952939544ca2`. CI run `48625195691` was still running, with six verification jobs active/completed and two macOS jobs queued; Browser E2E run `48625195774` was still running. No full pass is claimed.
- Both PRs remain Draft and GitHub reports mergeable=false. The updates are isolated on their existing feature branches; no merge, deployment, billing activation or migration execution occurred.


## Free-capacity enforcement scope — implementation caveat

Source review of migration 042 and `src/api/rinovyx-store-router.ts` found that the current three-product guard is **not plan-aware**:
- Migration 042's database trigger rejects the fourth active product for every tenant; it does not inspect an active subscription or an entitlement record.
- The store API also uses a fixed `FREE_ACTIVE_PRODUCT_LIMIT = 3` for product creation, with no paid-plan lookup.
- This is safe as a fail-closed V0.1 restriction while all paid offers remain draft and non-purchasable, but it means Base/Professional/Commercial/Enterprise capacity is not currently delivered even though those offers are now correctly catalogued.
- Before any paid plan is published or activated, both API and database enforcement must be redesigned around one authoritative, transactionally checked entitlement/capacity source. The database must remain the final concurrency-safe guard; API-only checks are insufficient. Tests must cover each plan boundary, expiry/suspension, downgrade behavior, concurrent creates, and archived-product restore.
- No migration or runtime capacity guard was changed in this audit. The Founder decision resolves the Free tier number only; it does not authorize paid entitlement activation.


## Public-help regression test follow-up — 2026-12-10

The first CI run after the commission wording correction exposed one expected-text assertion in `test/api/app.test.ts` that still required the obsolete “net merchandise after discount” phrase. The application TypeScript check, build and migration-source validation had passed; 826 tests passed and one failed (the stale public-help assertion). The test was updated to assert the approved “recorded selling price before store discount” wording.

- Corrected test commit / current PR #175 head: `2d86b75aea479c8438d3a1728948d98c99e7d62c`.
- Exact-head CI run `48625504872` was pending at the last poll; no pass is claimed yet.
- PR #175 Browser E2E on preceding help-copy head `d1abc9683d11e0a9cec1788b559248d9b1316580` passed (`48625269383`). The latest test-only head still requires its own CI result.


## Latest exact-head CI and ancestry checkpoint — 2026-12-10

This checkpoint supersedes the earlier pending-run notes above where the same branch head is concerned.

- PR #175 head `2d86b75aea479c8438d3a1728948d98c99e7d62c`: Browser E2E run `48625504780` succeeded. CI run `48625504872` has 7 of 9 jobs completed successfully; both macOS Node 22 and Node 24 jobs are still queued. Do not call CI green until both finish. Against the current buyer-checkout base head `4b42cd613c59662be856e33e2552d3b369a2d567`, the branch is diverged: 136 commits ahead and 44 behind. Rebase/ancestry reconciliation remains required; no force-push or merge.
- PR #180 head `2708f35403224275de2d672850431fcbec3fbfd3`: Browser E2E run `48625427981` succeeded. CI run `48625428006` has 7 of 9 jobs completed successfully; macOS Node 24 remains queued (and the remaining macOS matrix completion must be verified). Against current hybrid-revenue base head `c7f6ab093f926425d10f1df61841e370bb15dc75`, the branch is diverged: 34 commits ahead and 10 behind. Migration 047 collision and DB privilege hardening remain unresolved; no merge or payment activation.
- PR #184 head `df3494076f6951df60bb5ccc59e9a83ee96f51b3`: exact-head CI run `48624255401` completed with all 9 jobs successful, including PostgreSQL RLS, OIDC/BFF, dependency audit and Node 22/24 across Ubuntu/Windows/macOS. Browser E2E run `48624270404` succeeded. Against current PR #175 head `2d86b75aea479c8438d3a1728948d98c99e7d62c`, PR #184 is diverged: 37 commits ahead and 3 behind. Its scanner/verifier remains design-only; upload routes intentionally return 503 and must stay disabled.
- PR #183 remains an audit-only Draft. It has no current-head workflow run recorded in this checkpoint. Its mergeability flag does not authorize merging; it is documentation/tooling and should remain available as the integration gate until the feature branches are reconciled.

**Disposition:** Current test evidence is encouraging but not sufficient for integration. PR #175 and #180 are awaiting two macOS CI jobs each; PR #175/#180/#184 have diverged from their current target heads. Security, migration, financial-evidence and plan-entitlement blockers remain. No merge, deployment, production database operation, provider activation or financial operation was performed.

## Follow-up integration checkpoint — 2026-12-10 22:46 local

- Audit report commit: `e940ad94f377cf54c310640ed630953ccd865523`. Historical Free=20 wording in the earlier analysis sections has been explicitly marked superseded by the Founder decision Free=3; the obsolete `22:xx` timestamp placeholder was removed.
- PR #175 remains open/Draft/non-mergeable. Its current head is `2d86b75aea479c8438d3a1728948d98c99e7d62c`; against current buyer-checkout base it remains diverged (136 ahead / 44 behind; merge base `0c61a57bc3510816fc2f160342d2574193685806)). Changed files include migrations 048–050, while PR #180 independently adds migration 047 and OFG-02 uses overlapping migration numbers. Do not merge or rebase until the authoritative applied-migration ledger and full dependency chain are established.
- PR #180 remains open/Draft/non-mergeable at `2708f35403224275de2d672850431fcbec3fbfd3`; against current hybrid-revenue base it remains diverged (34 ahead / 10 behind; merge base `20308264fb8ca147a83486da6d25277b67d607c2`). Migration 047 still conflicts with buyer-capability/OFG migration numbering. The live checkout, invoice issuance, provider activation and entitlement enforcement gates remain closed.
- PR #184 head remains `df3494076f6951df60bb5ccc59e9a83ee96f51b3`. GitHub currently reports its mergeability flag as true, but comparison against latest PR #175 head still shows divergence (37 ahead / 3 behind; common ancestor `07dac10fc03aa8f1d5b7829e9163a1d700cc6709)). The PR adds migration 051 and removes the unsafe app-role upload paths, but does not provide a production scanner/verifier service. A mergeability flag is not approval to integrate; keep the dependency order and security gates intact.
- Exact-head CI poll: PR #175 run `48625504872` still has both macOS Node 22 and Node 24 jobs queued; other listed jobs succeeded. PR #180 run `48625428006` still has macOS Node 24 queued; other listed jobs succeeded. These runs are not complete. Previously recorded Browser E2E successes remain separate from CI completion.
- No branch rebase, force-push, merge, release, deployment, production migration, credential provisioning, scanner activation or financial action was performed.

## Trusted-upload privilege review and latest CI poll — 2026-12-10 22:46 local

- Focused source review of PR #175 migration 048 confirms the product-image transition function is owned by `infinyx_rinovyx_media_executor` (NOLOGIN/NOBYPASSRLS), but migration 048 explicitly grants EXECUTE to `infinyx_app`. This allows the ordinary application role to invoke the SECURITY DEFINER state transition with caller-selected `clean` status; tenant scoping is not proof of an independent malware scan.
- PR #175 migration 049 similarly assigns buyer clean-receipt registration to a NOLOGIN BYPASSRLS buyer executor while granting EXECUTE to `infinyx_app`. This is a separate trust-boundary defect and also carries a broad-RLS-owner concern. PR #184 migration 051 revokes PUBLIC and app-role EXECUTE on both functions and verifies effective app privileges, including inherited membership. It intentionally does not grant a verifier role.
- PR #184 implementation status confirms the containment is deliberately incomplete: product-image upload returns 503 before accepting bytes without a trusted processor; buyer receipt upload is disabled with a capability-redesign response and does not store bytes or call a scanner. No separately deployed verifier, authenticated database LOGIN identity, one-use attestation, queue, or recovery worker exists. Do not treat this security patch as upload feature completion.
- PR #175 exact-head CI run `48625504872`: 7 jobs succeeded; macOS Node 22 and Node 24 remain queued. PR #180 exact-head CI run `48625428006`: 8 jobs succeeded; macOS Node 24 remains queued. Neither CI run is complete. Previously successful Browser E2E runs do not substitute for the pending CI matrix jobs.
- Security integration acceptance required before enabling either upload path: dedicated verifier identity with NOBYPASSRLS, database-authenticated verifier completion, exact-object/digest/MIME/size binding, one-use replay-safe attestation, buyer capability reservation that never sends buyer token/hash to the verifier, FORCE RLS isolation, and direct-SQL negative tests. PR #184 has the direct privilege-revocation tests but not the complete verifier/reservation implementation.
- No code, migration, branch ancestry, role membership, secret, service, production database, or live upload setting was changed in this review. No merge/deploy/release was performed.

## Buyer receipt database-owner review and CI refresh — 2026-12-10

### Confirmed migration 049 behavior

- Migration 049 creates `infinyx_rinovyx_buyer_executor` as `NOLOGIN ... BYPASSRLS`, initially grants it `USAGE, CREATE` on schema `public`, and grants it checkout/receipt/review-event table privileges.
- It assigns both `rinovyx_buyer_checkout_status(bytea)` and `rinovyx_buyer_record_clean_receipt(...)` to that role. Therefore the status-read path and receipt-write path share the same broad RLS-bypass function owner; fixing only the receipt function would leave a hidden bypass dependency.
- The clean-receipt function itself inserts the receipt with `upload_state='clean'` and appends a `scan_clean` review event in the same transaction. Its inputs include API-supplied object key, digest, MIME and byte size, but the database function does not independently establish that those exact bytes were scanned. Migration 049 grants EXECUTE to `infinyx_app`.
- PR #184 migration 051 removes EXECUTE from PUBLIC and `infinyx_app` and asserts that the ordinary app role has no effective EXECUTE. The route also disables receipt upload. This is valid containment, not a replacement for the capability-reservation design.

### What the new negative tests prove — and what they do not

- PR #184 adds a PostgreSQL integration assertion that `infinyx_app` and a test role inheriting `infinyx_app` cannot execute either trusted clean-transition function; direct SQL calls through the app pool must fail with permission denied.
- The tests do not yet assert that the buyer executor role is NOBYPASSRLS, that its schema CREATE privilege is absent, that function ownership has moved to a least-privilege owner, or that the buyer status function no longer uses the bypass owner. Those remain explicit acceptance tests for the future migration.
- The test additions do not demonstrate the reservation/completion lifecycle, token-hash-scoped lookup policy, FORCE RLS behavior for a NOLOGIN capability owner, one-use verifier attestation, cross-tenant isolation, or crash recovery. These are still design-only requirements.

### Latest CI state

- PR #184 exact-head run `48624255401`: all 9 jobs completed successfully, including PostgreSQL RLS Integration, Dependency Security Audit, Keycloak OIDC/BFF, and Node 22/24 on Ubuntu, Windows and macOS. This is evidence for the containment patch at its recorded exact head only; it is not evidence that the scanner/verifier exists or that PR #184 can be safely merged independently of its base history.
- PR #175 run `48625504872`: 7 jobs succeeded; macOS Node 22 and Node 24 remain queued.
- PR #180 run `48625428006`: 8 jobs succeeded; macOS Node 24 remains queued.
- PR #184 remains Draft/open. Its base is the historical PR #175 commit `07dac10fc03aa8f1d5b7829e9163a1d700cc6709`, not the current PR #175 head. Do not merge based solely on GitHub's `mergeable=true` flag; ancestry and migration-order conflicts remain unresolved.

### Required next implementation sequence

1. Reconcile the authoritative migration ledger and all 047/048/049/050/051 migration identities across buyer checkout, OFG-02, subscription and media branches. No renumbering or applied migration assumptions without ledger evidence.
2. Replace the buyer executor bypass owner and redesign the buyer status lookup and receipt reservation together. Capability resolution must use a narrowly scoped, transaction-local token-hash policy; no BYPASSRLS verifier or app membership.
3. Keep reservation rows quarantined and append only receipt-received/quarantined events. Do not insert clean state or scan-clean events until verifier completion.
4. Implement isolated verifier LOGIN identity, attestation ingestion, one-use atomic completion and object-promotion reconciliation. The verifier must independently reopen/hash/scan the immutable quarantined object.
5. Add PostgreSQL 17 from-empty-chain tests for role attributes, owner/ACL/search_path, FORCE RLS, token lookup, cross-tenant denial, replay/concurrency and crash recovery. Run the complete CI matrix on the final exact head.

No migrations were executed, no roles or secrets provisioned, no branch rebased, and no merge/deploy/release or upload activation was performed.

## Buyer finance-review authorization boundary review — 2026-12-10

### Confirmed controls in migration 050

- The finance queue selects only receipts with `upload_state='clean'` and review state `submitted` or `under_review`; quarantined and rejected uploads are excluded.
- Receipt content references are returned only for clean uploads in submitted/under_review/verified/disputed/reversed states. The HTTP route serves them as private attachments with no-store, nosniff and sandbox CSP headers.
- Review operations lock the receipt and checkout rows, require a pending state, check an active platform staff account and active user-account security record, require the specific read/verify/reject permission, and reject a reviewer who has an active or suspended membership in the receipt's tenant. The API wrapper also enforces fresh MFA for buyer receipt read/verify/reject operations.

### Additional authorization weakness requiring remediation

- Migration 050 grants `infinyx_app` EXECUTE on the three SECURITY DEFINER buyer finance functions. Their database-side actor binding relies on equality between the supplied `p_actor_user_id` and `current_setting('app.user_id', true)`.
- The API sets `app.user_id` transaction-locally from the authenticated principal, but a PostgreSQL custom GUC is not itself an authenticated identity claim: a session using the application database role can set a custom `app.user_id` value. The SECURITY DEFINER functions then check that selected user's active staff/account/permission records, but do not independently verify the authenticated end-user session or fresh MFA assurance.
- Therefore the database functions do not independently enforce the API's MFA boundary. A caller able to issue SQL as `infinyx_app` could attempt to set the GUC to an eligible finance user's UUID and invoke the granted function directly, bypassing the HTTP route's MFA check. This is a database trust-boundary risk, not evidence that an external party has done so.
- Required remediation: do not treat a caller-settable GUC as proof of finance identity or MFA. Move finance-sensitive decisions behind a database-verifiable authenticated principal/authorization assertion with a narrowly scoped trusted boundary, or otherwise ensure the ordinary app role cannot directly invoke privileged finance functions. Add direct-SQL negative tests that spoof `app.user_id`, omit/stale MFA, and attempt list/content/verify/reject calls; prove that the database denies each path. Preserve independent reviewer checks and immutable audit records.

### Refreshed CI observation

- PR #175 run `48625504872`: PostgreSQL, Keycloak, dependency audit, Ubuntu 22/24 and Windows 22/24 succeeded; macOS Node 22 remained queued and macOS Node 24 was in progress at the latest poll. No full-matrix pass is claimed.
- PR #180 run `48625428006`: eight jobs succeeded and macOS Node 24 remained queued. No full-matrix pass is claimed.
- PR #175 remains Draft and GitHub reports `mergeable=false`; no rebase or merge was attempted.

This finding expands the security hold beyond upload verification: buyer finance read/review functions need a database-authenticated actor/MFA boundary before the finance workflow can be treated as release-ready. No live finance operation or production change was performed.

## Integration metadata and CI follow-through — 2026-12-10

- PR #180 description was corrected to remove stale offer bands (Professional 31–100, Commercial 101–300, Enterprise 301–1,000 and Special) and now reflects the Founder-approved V0.1 schedule: Free 0–3, Base 4–30, Professional 31–150, Commercial 151–500, Enterprise 501–2,000, with no Special tier. It also explicitly states that higher paid capacities are catalog definitions only while runtime entitlement enforcement remains fixed at three, and that paid offers stay non-purchasable.
- PR #180 remains Draft/open, mergeable=false, and its head/base are still diverged. Exact-head CI run `48625428006` has 8/9 jobs successful; macOS Node 24 remains queued. No complete CI pass is claimed.
- PR #175 exact-head CI run `48625504872` has 8/9 jobs successful; macOS Node 22 remains queued. macOS Node 24 has now completed successfully. PR #175 remains Draft/open and mergeable=false. No complete CI pass is claimed.
- PR #175 description does not contain the obsolete Free 20 / Special / prior paid capacity bands; its latest appended design-only notes correctly keep upload disabled pending verifier and migration reconciliation.
- PR #184 remains Draft/open. Its containment CI previously completed all 9 jobs successfully, but it is based on a historical PR #175 commit and remains unsuitable for integration without lineage reconciliation.
- No PR was merged, rebased, retargeted or deployed. No migration or production operation was performed.

## Expanded platform-finance database trust-boundary review — 2026-12-10

### Confirmed role configuration in migration 039

- Migration 039 creates `infinyx_platform_finance_executor` as `NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS`. It grants this role narrowly selected table privileges, grants temporary schema CREATE for function ownership transfer, then revokes schema CREATE.
- The role owns the platform finance SECURITY DEFINER functions, including authorization checking, payment verification/rejection, payment queue/list/detail and settlement listing. The role is not a login identity; its BYPASSRLS attribute applies while those SECURITY DEFINER functions execute.
- The application role receives EXECUTE on the platform finance functions. Migration 039's `platform_check_permission` also binds the supplied actor UUID to `current_setting('app.user_id', true)`; that custom GUC is set by the API but is not cryptographically/database-authenticated and can be caller-set by a SQL session using the app role.

### Scope expansion

- The caller-settable-GUC issue is not limited to the new buyer-receipt functions in migration 050. It also affects the older migration-039 finance SECURITY DEFINER entry points wherever their database-side authorization relies on that same GUC comparison and the API-only MFA step-up.
- A direct SQL caller able to act as `infinyx_app` may attempt to select an eligible platform finance user's UUID in `app.user_id` and invoke any exposed finance function for which that user has permission. For payment verification/rejection this could bypass the HTTP route's fresh-MFA gate; for list/detail functions it could expose privileged finance data. This is a conditional database trust-boundary weakness, not evidence of observed exploitation or proof that application credentials have been exposed.
- The current API checks remain useful for normal HTTP requests, but they do not independently protect SECURITY DEFINER entry points against direct SQL invocation under the application role.

### Required remediation expanded

- Inventory every SECURITY DEFINER finance function in migrations 039 and 050, not just buyer receipt functions.
- Remove direct application-role EXECUTE from sensitive entry points unless the database can verify an unforgeable authenticated principal and fresh MFA assertion. A caller-settable GUC must not serve as that proof.
- Use a narrowly scoped trusted DB boundary (for example, a separately authenticated verifier/session assertion whose signing key is unavailable to the ordinary SQL caller), with expiry, audience, actor, permission, transaction binding and replay protection; alternatively redesign so the ordinary application role cannot directly invoke privileged finance functions.
- Add direct-SQL negative tests for forged actor GUCs, absent/stale MFA and unauthorized invocation across payment verify/reject, buyer receipt list/content/review and settlement-sensitive operations. Confirm the ordinary app role cannot bypass the boundary while intended API flows still work.
- Keep finance decisions, buyer receipt review and any settlement mutation fail-closed until the expanded boundary is implemented and tested. No production grants, roles, migrations or financial operations were changed in this audit.

## Product-image quarantine failure-path review — 2026-12-10

- In PR #175's product-image route, the metadata row is inserted in `quarantined` state before the malware scan. If the scanner returns a non-clean result other than `infected`, the route returns 503 but does not transition the metadata row to a terminal state or delete the quarantined object. The outer error handler likewise does not consistently reconcile storage and metadata after failures occurring after the initial insert.
- If the object is promoted to the clean directory but the subsequent database transition fails, storage can contain a clean-area object while its metadata remains quarantined. The API does not expose it because listing filters for `scan_status='clean'`, but it becomes an orphan/inconsistent object requiring reconciliation.
- The private-media runbook already identifies the missing bounded cleanup/reconciliation job, interrupted-promotion recovery, orphan reconciliation, quotas and retention as activation blockers. This source review confirms the concrete image-upload failure paths behind that documented gap.
- Buyer receipt upload differs: its route attempts to delete the object on scanner non-clean results and on database-recording errors. That does not resolve the separate database-verifiable scanner-attestation issue: the old migration 049 function can record caller-supplied metadata as `clean`, and PR #184's containment deliberately disables that upload path.
- Required before image activation: a durable upload state machine with retryable scanner-unavailable handling, atomic/recoverable object promotion, terminal rejection state, idempotent reconciliation for DB/storage split-brain, bounded cleanup, per-tenant quotas and auditable retention. Test scanner timeout, process crash before/after promotion, DB outage after promotion, duplicate retry and cleanup races. No storage or database operation was executed.

## Buyer capability and receipt-function privilege details — 2026-12-10

- Migration 047 creates `rinovyx_buyer_checkout_status(bytea)` as SECURITY DEFINER, transfers ownership to `infinyx_platform_finance_executor` (the NOLOGIN BYPASSRLS role defined by migration 039), and grants EXECUTE to `infinyx_app`. The function accepts a SHA-256 token hash and returns the checkout status, order summary, disclosure version, and the exact seller payment instruction snapshot. This is an intentional capability lookup design, but its cross-RLS behavior depends on strict secrecy of the capability hash and the API's token handling; tests should verify expired/revoked tokens and cross-checkout hash isolation at the SQL boundary.
- Migration 049 creates `infinyx_rinovyx_buyer_executor` as NOLOGIN BYPASSRLS and transfers ownership of both buyer checkout-status and receipt-recording SECURITY DEFINER functions to it. The role is granted temporary schema CREATE only for ownership transfer and then has CREATE revoked; this does not remove its BYPASSRLS attribute.
- Migration 049 grants `infinyx_app` EXECUTE on `rinovyx_buyer_record_clean_receipt`. The function validates caller-supplied object key, digest, MIME and byte size, then writes `upload_state='clean'` and a `scan_clean` event. It does not receive or verify a scanner attestation, object-store digest, or verifier identity. Thus its clean-state assertion is a trust placed in the application caller, not a database-verified malware scan.
- Migration 051's revocation of application-role EXECUTE is therefore an appropriate containment measure, but leaves the buyer receipt flow intentionally unavailable until a dedicated verifier/attestation path is implemented. The 047 status lookup function and 049 receipt recorder have different risk profiles and should not be treated as equivalent: the former is a bearer-capability read; the latter is a privileged clean-state write.
- Acceptance tests for buyer capability lookup must include invalid hash length, random/unknown hash, expired capability, revoked capability, tenant-isolated payment instruction, and no sensitive buyer PII in returned JSON. Receipt tests must prove an ordinary app SQL session cannot mark a file clean, forge scan events, or attach a clean verdict to an object whose digest/MIME/size differ from verifier-attested bytes.

## Subscription migration 047 direct-DML trust-boundary review — 2026-12-10

### Confirmed privilege and state-insertion gap

- The subscription branch's `047_rinovyx_subscription_billing_foundation.cjs` grants `infinyx_app` direct SELECT/INSERT and selected UPDATE privileges on subscriptions, invoices, payment attempts and payment events. It has no dedicated provider-verifier role or SECURITY DEFINER transition boundary.
- The table CHECK constraints validate shape and field consistency, but the state-transition triggers are UPDATE-only. Initial INSERTs can therefore be attempted with already-advanced states such as an `active` subscription, a `paid` invoice with `paid_at`, or a `verified` payment attempt with caller-supplied provider reference and verification timestamp, subject to the remaining row constraints.
- Because the ordinary application role can INSERT these records directly, the intended HTTP/provider-verification workflow is not the only database path capable of creating financial state. A SQL caller acting as `infinyx_app` can potentially fabricate paid/verified state without a verified ZarinPal response. This is a conditional privilege-boundary weakness, not evidence of actual abuse or credential exposure.
- The table RLS policies also rely on the caller-settable `app.tenant_id` GUC. That is useful for tenant scoping in normal application transactions but is not an independently authenticated tenant assertion against arbitrary SQL access as the application role.

### Required remediation before any subscription activation

- Revoke ordinary application-role INSERT/UPDATE privileges that can create or advance financial state. Route creation and transitions through narrowly scoped database functions whose execution identity and provider-verification evidence are independently authenticated.
- Enforce valid initial states with database constraints/triggers as defense in depth; an INSERT must not be able to create `active`, `paid`, `verified`, `reversed` or equivalent terminal states without an independently verified transition.
- Bind each transition to a persisted invoice/payment attempt, exact amount/currency/exponent, provider account, authority, provider reference, event identity, payload fingerprint, tenant, and one-use replay-safe verification result.
- Add direct-SQL negative PostgreSQL tests using the ordinary app role: attempt forged active subscription, paid invoice, verified payment attempt, forged provider event, cross-tenant GUC switching, replay, duplicate authority and post-verification mutation. Prove all are denied while the trusted verifier path succeeds.
- Keep subscription offers non-purchasable and payment/activation routes disabled. Migration 047 is still code-only and conflicts with other PR migration 047s; do not apply, renumber or activate it until shared migration lineage is reconciled and the database trust boundary is redesigned.

### Migration 039 function inventory precision

- Re-read the complete migration 039 source in the buyer-checkout branch lineage. It defines nine SECURITY DEFINER functions; all nine explicitly pin `search_path = pg_catalog, public`. No unpinned SECURITY DEFINER search_path defect was found in this migration review.
- The seven application-granted entry points include permission check, payment verify/reject, payment submission list/detail, and settlement list. The sensitive finance functions compare the supplied actor UUID with `current_setting('app.user_id', true)`, then check active staff status, account status and permission assignment. Since an ordinary SQL caller using the application role can set a custom GUC for its own session, this comparison is not a cryptographically trusted identity assertion. The role/permission checks still constrain the spoofed identity to an eligible staff account; the identified weakness is the missing independent proof that the SQL caller is that actor and has satisfied fresh MFA.
- This distinction matters: the review confirms a caller-controlled identity binding weakness, not a blanket bypass of role permissions, and confirms that search_path pinning is present in all nine SECURITY DEFINER functions reviewed.


## API MFA and database boundary cross-check — 2026-12-10

### API controls confirmed in source

- Re-read `src/api/platform-finance-router.ts` and `test/api/platform-finance-router.test.ts` on `feat/rinovyx-product-image-upload`.
- The shared API transaction wrapper obtains an authenticated principal, begins a transaction, sets `app.user_id` transaction-locally from that principal, checks platform permission, and applies `isFreshPlatformFinanceMfa` before executing the protected operation.
- The explicit MFA-gated permissions include payment verify/reject and buyer payment read/verify/reject. Consequently, buyer receipt queue listing, receipt-content reference lookup, and receipt verify/reject are MFA-gated at this API boundary. The buyer payment-instruction read/verify/reject endpoints also use the buyer-payment permission family.
- Existing tests cover stale-MFA rejection before the buyer receipt list function and before the buyer receipt review function are called; they also cover unauthenticated access and permission denial before content-reference lookup. These are API-level tests with a mocked PostgreSQL client, not direct-SQL proof.
- The shared wrapper does not add a database-verifiable MFA assertion. It only sets the custom GUC `app.user_id` after authenticating the HTTP principal. The migration-050 SECURITY DEFINER functions compare their supplied actor UUID to that GUC and then check staff/account/permission records; they do not independently verify MFA freshness or the HTTP session.

### Provider-level MFA acceptance gate

- `docs/security/PLATFORM-FINANCE-MFA-STEP-UP-001.md` states that the Keycloak interoperability harness proves ordinary Authorization Code + PKCE and BFF session lifecycle, but does not prove the deployed realm presents an actual OTP challenge or emits the required signed ACR/AMR values after second-factor completion.
- The documented acceptance gate requires exercising a realm with enforced MFA, capturing and validating signed ID-token ACR/AMR/auth_time claims, and completing a separate security review of the provider mapping. Requested `acr_values`, `prompt=login`, and `max_age=0` are explicitly not proof of an actual second factor.
- Therefore three distinct layers must not be conflated: (1) API code enforces freshness against the session's stored assurance; (2) the database SECURITY DEFINER entry points do not independently bind the SQL caller to that assurance; and (3) real provider enforcement and claim semantics remain an external acceptance gate until an actual realm test is captured.

### Required negative-test expansion

- Preserve the existing API tests and add database integration tests using a real ordinary `infinyx_app` SQL session. Attempt to set `app.user_id` to an eligible finance user's UUID and directly call each exposed migration-039 and migration-050 finance SECURITY DEFINER function. Prove that list, content, verify and reject operations fail without a database-verifiable principal/MFA assertion.
- Add positive integration coverage through the intended trusted API boundary after a real provider MFA test has established the exact ACR/AMR/auth_time mapping.
- Do not characterize current API MFA checks as absent: they exist in the inspected routes and tests. The blocker is that they are not a database-enforced boundary against direct SQL invocation, and the real Keycloak second-factor behavior remains unproven.
- No source code, database role, grant, migration, provider configuration, or live financial state was changed by this follow-up review.


## Finance SECURITY DEFINER test matrix — 2026-12-10

- Added `docs/audit/RINOVYX-FINANCE-SECURITY-DEFINER-TEST-MATRIX-001.md` as a separate, source-grounded specification for the app-granted SECURITY DEFINER entry points in migrations 039 and 050.
- The matrix separates the existing API MFA controls from the missing database-verifiable caller/MFA boundary, identifies each callable function and its intended access, and defines direct-SQL negative tests with explicit no-side-effect assertions.
- It also defines the required disposable PostgreSQL role fixture and acceptance criteria. These are test requirements, not executed test results.
- Commit: `65ddbcf270a8c102a78d2b735ed34a6a1a05a563`.
- The new document was fetched back from the audit branch after creation and its content was verified. PR #183 remains Draft/open and GitHub currently reports `mergeable=false`; no merge or operational action was taken.


## Buyer capability versus verifier boundary — source-level clarification (2026-12-10)

- Exact migration 047/049/050 review confirms `rinovyx_buyer_checkout_status(bytea)` remains executable by `infinyx_app`; migration 049 assigns ownership to `infinyx_rinovyx_buyer_executor` (NOLOGIN, BYPASSRLS), and migration 050 replaces the function body to expose receipt review status/rejection explanation without revoking that capability grant. It is a bearer-capability status lookup, distinct from platform finance review functions.
- The function validates 32-byte token-hash length and requires an unrevoked, unexpired checkout match. These checks do not remove the need to prove high-entropy capability generation, hash-only storage, revocation/expiry, tenant isolation, minimal output, and strict non-disclosure of token/hash to scanner services and logs.
- Exact migration 051 in PR #184 revokes PUBLIC and ordinary-app EXECUTE on product-image scan transition and buyer clean-receipt registration, and verifies effective privileges after inherited memberships. It intentionally provisions no replacement verifier role. It does not revoke the distinct buyer checkout-status capability EXECUTE grant, alter buyer-executor NOLOGIN/BYPASSRLS ownership, or add a DB-verifiable scanner attestation.
- Accordingly, PR #184's containment is scoped to clean-state transition calls; it does not, by itself, resolve the buyer capability owner's RLS boundary or the separate platform finance actor/fresh-MFA trust boundary. Added distinct tests and acceptance notes to `RINOVYX-FINANCE-SECURITY-DEFINER-TEST-MATRIX-001.md`.
- New matrix revision commit: `26f7d9601ac95c6a27a6c464a3409157d7dd3995`. No database test was run; no migration was applied, no grant/role was changed, and no merge/deployment occurred.


## API-side MFA provenance versus database-side enforcement (2026-12-10)

Exact source review of `src/web/oidc-bff.ts`, `src/web/session-store.ts`, `src/web/session-auth.ts`, `src/core/verified-web-session.ts`, `src/core/authenticated-principal.ts`, `src/api/platform-finance-router.ts`, and `src/security/mfa-assurance.ts` confirms the ordinary HTTP finance path performs a real step-up check: verified OIDC ID-token claims are parsed; configured ACR/AMR and freshness are checked; step-up is bound to the existing session and exact user/issuer/subject; assurance is persisted in the encrypted session token bundle; and only a PostgreSQL-loaded session carrying the module-private verified marker can produce the API principal. The finance router checks this assurance before invoking protected list/content/review SQL functions. Missing MFA policy fails closed. The OIDC request uses `acr_values`, `prompt=login`, and `max_age=0`.

This narrows, but does not eliminate, the earlier finding: the normal API route has an MFA gate; the database SECURITY DEFINER functions do not independently validate the step-up proof. They rely on `app.user_id` matching the supplied actor UUID plus active staff/account and permission. Because the ordinary app SQL role can set a custom GUC in its own SQL session, direct SQL invocation may spoof an eligible staff UUID and bypass the API-only MFA gate. This is a conditional direct-database trust-boundary exposure, not evidence that the HTTP route is missing MFA or that exploitation occurred.

The remediation must therefore preserve the existing API step-up flow while adding database-enforced proof (or removing ordinary-app EXECUTE and routing through a trusted DB boundary). The proof must be short-lived, actor/permission/audience bound, transaction bound, replay resistant, and independently validated by PostgreSQL; the API's current session check alone is insufficient. Test matrix updated with OIDC/session provenance tests and direct-SQL negative tests. No OIDC provider, PostgreSQL database, or test suite was executed during this source review.


## Scope of fresh MFA on privileged financial reads (2026-12-10)

Review of `src/api/platform-finance-router.ts` confirms that fresh MFA is enforced for payment verify/reject, buyer-payment read/verify/reject permissions. It is not enforced for `platform.finance.payment.read` or `platform.finance.settlement.read`. Migration 039 shows the payment-submission list/detail functions expose payment references, evidence notes, tenant/statement IDs, amounts, submitter IDs/timestamps and review metadata; settlement list exposes tenant IDs, dates, due/disputed amounts and states. These are privileged cross-tenant financial records, though the routes still require an authenticated principal and platform permission.

No evidence establishes that this policy is unintended, so this is a security-policy decision—not a confirmed vulnerability. Before real finance data is enabled, the Founder/security owner must decide whether those two read permissions also require fresh MFA. If yes, add them to the gate and negative tests; if no, record explicit risk acceptance, role scope, baseline session assurance and audit expectations. Matrix updated accordingly. No policy behavior or code was changed.


## Exact migration 050 buyer-receipt finance review source inspection (2026-12-10)

Reviewed complete `migrations/050_rinovyx_buyer_receipt_finance_review.cjs` (source SHA `d51bf9fea4e3370357af7c791088d4ce8a1cbffb`). The buyer status SECURITY DEFINER function is owned by the NOLOGIN/BYPASSRLS buyer executor, requires a 32-byte token hash and an unrevoked/unexpired checkout, and returns order summary, pinned seller payment instruction (including IBAN), receipt status and latest rejection explanation. This is a bearer-capability endpoint and needs entropy/hash/revocation/expiry/output-minimization and secret non-disclosure tests.

The platform receipt queue exposes buyer name/phone and order/payment metadata for clean pending receipts, capped at 500, and writes privileged-action audit events. Content-reference lookup exposes only object key/MIME/size for clean evidence and records an evidence-access event; the HTTP layer streams it with private/no-store and sandbox/nosniff headers. Review locks receipt/checkout rows, enforces verify/reject permission, valid rejection reason, pending/clean state, and excludes active or suspended tenant members as reviewers; it records review and privileged-action events. The correlation UUID is an audit correlation field, not identity or MFA proof.

All three finance functions remain SECURITY DEFINER under the platform finance executor and EXECUTE is granted to `infinyx_app`. Actor validation still depends on the caller-settable `app.user_id` GUC plus active staff/account/permission checks. This is the same conditional direct-SQL bypass boundary already identified; the API step-up check is not independently enforced by PostgreSQL. Matrix now includes exact migration 050 review-state, concurrency, reviewer conflict, tenant-isolation, audit atomicity and spoofed-GUC test cases.

No SQL/database tests were executed and no migration/role/grant was changed.


## Buyer receipt lifecycle and clean-state attestation boundary (2026-12-10)

Exact source review of migrations 046 and 049 confirms that checkout terms/order summary/payment-instruction version are immutable snapshots; receipt metadata and review events are immutable/retained; buyer evidence tables use ENABLE + FORCE RLS with tenant scope; and seller IBANs are checksum-validated and payment-instruction versions are immutable. The buyer capability endpoint returns the full IBAN only for the exact instruction version pinned to that checkout, so valid unexpired/unrevoked capability protection is critical.

Migration 049 creates the buyer function owner as NOLOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION, BYPASSRLS, with narrowly scoped table grants and schema CREATE revoked after ownership transfer. Its `rinovyx_buyer_record_clean_receipt` SECURITY DEFINER function accepts app-supplied capability hash and object metadata, validates syntax/MIME/size/capability, but does not itself contact or authenticate an external scanner; it inserts the receipt directly as clean and emits a `scan_clean` event. Migration 049 grants EXECUTE to `infinyx_app`; PR #184 migration 051 revokes that ordinary-app EXECUTE path and deliberately does not grant a replacement verifier. This is a critical containment boundary: do not regrant app EXECUTE, and keep uploads disabled until a dedicated verifier authenticates an attestation bound to the exact stored object and digest.

The clean-digest unique index covers all clean-upload rows, including receipts later rejected by finance. Therefore a buyer attempting to resubmit the identical file after finance rejection receives a duplicate result rather than a new receipt. This may be intentional anti-replay behavior; product copy and tests must make clear whether a rejected receipt requires different evidence. It is not changed by this audit.

Matrix now includes exact lifecycle, RLS, app-role denial, scanner attestation, capability/IBAN and rejected-identical-digest policy cases. Source review only; no migrations or PostgreSQL tests were run and no role/grant changes were made.


## Additional buyer-upload preflight finding — resource exhaustion before capability validation

Review of `src/api/rinovyx-buyer-capability-router.ts` (source SHA `d3700954667fbcec7c661c566803db8e2585dbc7`) found that receipt POST validates Bearer token syntax and computes its hash, but does not establish that the capability exists, is unexpired or is unrevoked before accepting/storing the upload and invoking MIME detection and ClamAV. The database capability check occurs only after those expensive steps and after clean-directory promotion. A caller with a syntactically valid but invalid/revoked/expired token can therefore consume up to the configured 10 MiB storage and scanner budget per request without possessing a valid checkout capability. Classify as a confirmed source-level resource-exhaustion/DoS exposure in the reviewed branch, separate from the previously documented DB clean-state trust defect.

Required fix before any buyer receipt upload is enabled: a read-only capability preflight before body consumption, rate/concurrency and per-capability quotas, atomic one-upload reservation before scanning, expiry/release handling for failed scans, and final verifier consumption bound to checkout plus exact object attestation. Add tests proving invalid/expired/revoked capabilities never call storage or scanner, concurrent reservations cannot exceed policy, failures release/expire reservations, and raw tokens are never logged or sent to scanner infrastructure. No code or DB changes were made; no tests were run. Keep route disabled pending this and the independent verifier/attestation boundary.


### Containment status in PR #184

The above buyer preflight issue is present in the reviewed PR #175/base-branch implementation. Exact source review of PR #184 branch `fix/rinovyx-upload-scanner-boundary-20261210`, `src/api/rinovyx-buyer-capability-router.ts` (SHA `dcb6950b0a46214e9015a19b16212ddb0fed86bb`), confirms the receipt POST route now returns HTTP 503 `receipt_capability_redesign_required` before accepting or storing receipt bytes. It validates token syntax only to preserve a not-found response for malformed credentials; it does not attempt upload. PR #184 product-image route also fails closed with HTTP 503 when its separate `trustedProcessor` dependency is absent and passes only an opaque image ID to that processor. This is effective containment while the features remain disabled, not completion of the missing reservation/verifier architecture. Preserve the disabled state until the redesign and its tests are implemented.


### Buyer executor schema privilege — ordered migration check

The migration-order concern is now resolved by exact source inspection. Migration 049 (`d98dd9596a9b1d48f28cc4d53355beacd8c23b62`) creates `infinyx_rinovyx_buyer_executor` as NOLOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION, BYPASSRLS; temporarily grants `USAGE, CREATE` on schema `public` so the role can receive function ownership; then explicitly revokes schema `CREATE` at line 135 after transferring ownership of both buyer functions. Migration 050 reasserts the buyer checkout status function owner but does not regrant schema CREATE. Migration 051 (`fb24df1de623573bf14b3774c997695361a8f360`) revokes PUBLIC and `infinyx_app` EXECUTE on both product-image scan transition and buyer clean-receipt registration, then checks effective `has_function_privilege('infinyx_app', ..., 'EXECUTE')` and aborts if inherited membership/ACLs still provide access. It does not grant a replacement verifier role.

Therefore, do not list lingering schema CREATE on the buyer executor as an open finding: the migration explicitly revokes it. Remaining concerns are the executor's BYPASSRLS ownership scope, the buyer status function's use of that owner, the need to prove effective table/function privileges after the full migration chain, and the absence of a dedicated verifier identity. Migration 051's privilege assertion is source-confirmed; it has not been executed against a database in this audit.


## Schema-readiness gate: role drift is not attested (2026-12-10)

Exact source review of `src/persistence/rinovyx-schema-readiness.ts` (blob `2f5d9f3045620be00796a425d5e3c86a8f5192e8`) confirms startup readiness checks only the presence of required tables, function signatures and two role names. Its own comment explicitly says it does not prove grants, RLS policies, backup readiness or production data correctness. The associated test `test/persistence/rinovyx-schema-readiness.test.ts` checks missing-object reporting, not role attributes, function ownership, effective EXECUTE ACLs, or RLS/FORCE RLS policy state.

This matters because the two executor roles have materially different intended boundaries: migration 048 creates `infinyx_rinovyx_media_executor` with `NOBYPASSRLS`, whereas migration 049 creates `infinyx_rinovyx_buyer_executor` with `BYPASSRLS`. Migration 048 revokes schema CREATE and later schema USAGE from the media executor; migration 049 revokes schema CREATE from the buyer executor. Mere role existence at startup would not detect an out-of-band change to BYPASSRLS, role membership, function owner, grants, or table RLS flags/policies.

Classify this as a schema-drift detection gap, not proof that the current database is misconfigured. Before production finance/media activation, add a read-only catalog attestation (or equivalent deployment verification) for role flags and memberships, exact SECURITY DEFINER owners, effective EXECUTE grants, schema ACLs, and ENABLE/FORCE RLS plus expected policies. Fail closed on unexpected drift. No database was queried or changed in this source-only review.


## Exact-head CI evidence for PR #184 containment branch (2026-12-10)

The current PR #184 head was re-read from GitHub as `df3494076f6951df60bb5ccc59e9a83ee96f51b3`. GitHub Actions runs associated with that exact SHA report CI run `48624270335` completed successfully with all nine jobs green: PostgreSQL RLS integration, Keycloak OIDC/PostgreSQL BFF interoperability, dependency security audit, and the six Ubuntu/macOS/Windows Node 22/24 verification jobs. Browser E2E run `48624270404` also completed successfully, with its RTL browser E2E job green.

This evidence validates the PR #184 containment branch and its negative privilege/API tests on that exact head. It does **not** establish that a trusted scanner/verifier worker exists, that a dedicated verifier LOGIN role or attestation schema has been deployed, that migrations were applied to a shared database, or that uploads are safe to enable. The product-image processor remains an interface contract; buyer receipt upload remains deliberately disabled. Preserve the release block.

The current PR #183 audit-documentation head is `f4a0a5529c8e79d2e8ab8f1e7647b2837817c93f`. A lookup for both `pull_request` and `push` workflow events returned no runs associated with that exact SHA. Therefore no CI result is claimed for the latest PR #183 head; its migration checker and documentation changes still require exact-head validation before that audit PR is considered verified. No merge, database operation, deployment, or upload activation was performed.


## Runtime composition check — trusted processor is not wired (2026-12-10)

Exact source review of PR #184 files `src/server.ts`, `src/api/rinovyx-app.ts`, `src/storage/rinovyx-media-dependencies.ts`, and `src/api/rinovyx-product-image-router.ts` confirms the current server composition can construct a private filesystem store and a healthy ClamAV scanner, but it passes only `{ store, scanner }` into the API. It does not construct or inject a `trustedProcessor`; that dependency is optional in the type and is deliberately absent from the server composition. The product-image POST route explicitly returns HTTP 503 `product_image_trusted_scanner_unavailable` when it is absent, before consuming the request body. Thus a healthy ClamAV daemon and durable media volume alone cannot activate product-image uploads in this branch. This is fail-closed behavior, not an implementation of the isolated verifier.

The buyer receipt POST route independently always returns HTTP 503 `receipt_capability_redesign_required` after syntax-only bearer validation and before reading/storing the body. There is no runtime switch in this route that enables the old upload path.

Activation therefore requires an actual isolated verifier implementation, a separately authenticated database identity, exact-object attestation and replay controls, recovery/reconciliation, and negative PostgreSQL tests. Do not treat setting the existing media-root or ClamAV configuration as sufficient. No runtime configuration, database, or deployment was changed during this review.
