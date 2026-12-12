# RINOVYX V0.1 Migration Chain Reconciliation 001

Status: provisional integration plan — NOT approved for migration execution  
Scope: resolve duplicate migration numbers across PR #174, OFG-02, PR #175 and PR #180.  
Authority: this plan does not authorize database changes, migration execution, role/grant/RLS changes, production deployment or release.

## 1. Current collision inventory

| Source | Current migration | Purpose | Collision |
|---|---|---|---|
| PR #174 | 046 `rinovyx_buyer_checkout_payment_evidence` | Seller payment instructions, buyer checkout and receipt evidence foundations | No known number collision |
| PR #174 | 047 `rinovyx_buyer_capability_status` | Public buyer capability status | OFG-02 047 and PR #180 047 |
| OFG-02 base | 047 `rinovyx_order_financial_snapshots` | Immutable order financial snapshots | PR #174, PR #180 |
| OFG-02 base | 048 `rinovyx_order_financial_evidence` | Financial evidence components | PR #175 |
| OFG-02 base | 049 `rinovyx_order_financial_consumer_provenance` | Consumer provenance | PR #175 |
| PR #175 | 048 `rinovyx_product_images` | Private product-image metadata and RLS | OFG-02 048 |
| PR #175 | 049 `rinovyx_buyer_receipt_upload` | Buyer receipt storage and upload evidence | OFG-02 049 |
| PR #175 | 050 `rinovyx_buyer_receipt_finance_review` | Independent finance receipt review | PR #174 capability status after renumbering |
| PR #180 | 047 `rinovyx_subscription_billing_foundation` | Subscription, invoice, payment-attempt and provider-event persistence | PR #174 and OFG-02 047 |

## 2. Provisional final sequence

| Proposed number | Migration file | Source |
|---:|---|---|
| 042 | `042_rinovyx_free_active_product_capacity.cjs` | PR #172 / product capacity foundation |
| 043 | `043_rinovyx_product_taxonomy.cjs` | PR #173 |
| 044 | `044_rinovyx_category_commission_policy.cjs` | PR #173 |
| 045 | `045_rinovyx_net_merchandise_commission_basis.cjs` | PR #173 |
| 046 | `046_rinovyx_buyer_checkout_payment_evidence.cjs` | PR #174 |
| 047 | `047_rinovyx_order_financial_snapshots.cjs` | OFG-02 |
| 048 | `048_rinovyx_order_financial_evidence.cjs` | OFG-02 |
| 049 | `049_rinovyx_order_financial_consumer_provenance.cjs` | OFG-02 |
| 050 | `050_rinovyx_buyer_capability_status.cjs` | PR #174 (renumber current 047) |
| 051 | `051_rinovyx_product_images.cjs` | PR #175 (renumber current 048) |
| 052 | `052_rinovyx_buyer_receipt_upload.cjs` | PR #175 (renumber current 049) |
| 053 | `053_rinovyx_buyer_receipt_finance_review.cjs` | PR #175 (renumber current 050) |
| 054 | `054_rinovyx_subscription_billing_foundation.cjs` | PR #180 (renumber current 047) |

This is a candidate ordering only. Validate actual foreign-key, function, trigger, seed, startup-readiness and test dependencies before applying it. Do not renumber branches independently; perform the complete sequence on one integration branch after dependency rebases.

## 3. Required integration order

1. Rebase PR #173 onto its current product-capacity base and verify exact-head CI.
2. Rebase PR #174 onto the exact PR #173 head; retain migration 046, move capability-status migration after OFG-02, and preserve the buyer PII grant restrictions.
3. Reconcile OFG-02 migration 047–049 with the exact order schema and Founder-approved DEC-OFG-03-01. Confirm all unknown financial components remain unknown, not zero.
4. Rebase PR #175 onto the reconciled PR #174 + OFG-02 chain; renumber private product images, buyer receipt upload and finance review to 051–053. Preserve the receipt deduplication index and safe rollback behavior.
5. Rebase PR #180 onto the exact hybrid revenue base and place subscription billing at 054 only after financial-state privilege hardening, signed callback design and payment-processor tests are complete.
6. Reconcile PR #179 as a duplicate comparison branch; do not merge PR #179 and PR #180 independently because #180 contains the shared client/catalog plus the more complete verification/persistence adapter.
7. Run migration syntax checks, disposable PostgreSQL apply/rollback tests, RLS/grant/trigger tests, cross-tenant tests and the full Node/OS CI matrix on the final integration head.
8. Review the exact final migration list and applied-history state before any Founder request for database authorization.

## 4. Non-negotiable gates

- Never run these migrations against production or the private demo database.
- Do not treat CI's disposable PostgreSQL database as proof that any persistent database has been migrated.
- Do not execute migration, seed, role, grant, RLS or backfill operations until the Founder explicitly authorizes the exact final sequence and target.
- Preserve forward-only financial evidence migrations. Do not add rollback logic that deletes financial history or removes constraints owned by earlier migrations.
- Do not activate checkout until immutable order financial snapshots, verified seller payment instructions, buyer disclosures and delivery privacy are complete.
- Do not activate uploads until durable private storage, ClamAV health/signature freshness, full decode/normalization, EXIF stripping, dimensions/pixel limits, quotas, retention, orphan reconciliation and backup/restore are proven.
- Do not activate paid subscriptions until signed callback state, app-role financial-state restrictions, invoice issuance, atomic provider evidence consumption, legal/accounting review and provider onboarding are complete.

## 5. Acceptance evidence

The integration branch is not ready until it records:
- exact source PR head SHA for every included component;
- one unique ordered migration list with no duplicate numbers;
- migration syntax check and disposable PostgreSQL apply test;
- PostgreSQL RLS, role-grant, function-owner, trigger and privilege-negative tests;
- concurrency/idempotency and rollback tests;
- exact-head CI and Browser E2E results;
- a documented Founder approval request for any operation beyond draft code/documentation.

No migration execution or production operation is authorized by this document.


## 6. Critical cross-lineage correction — 2026-12-10

**This section supersedes the provisional sequence in Sections 1–3. That sequence is withdrawn and must not be used for renumbering, rebasing, migration execution or integration.** A wider comparison of the actual PR branches found a second migration lineage that the earlier provisional inventory did not include.

### 6.1 Product / buyer / media lineage

Verified PR metadata and changed-file inventories:

| Source | Branch / exact head observed | Migration numbers in this line |
|---|---|---|
| PR #171 | `feat/rinovyx-free-product-capacity` / `fbd4b572acaf314c79333cdf54e203f3dc443d70` | 042 free active-product capacity |
| PR #173 | `feat/rinovyx-product-taxonomy` / `ee3f5ca4fc89146af3f8f5f035e3d4bc5750ae07` | 043 product taxonomy; 044 category commission policy; 045 net-merchandise commission basis |
| PR #174 | `feat/rinovyx-buyer-checkout-payments` / `4b42cd613c59662be856e33e2552d3b369a2d567` | 046 buyer checkout/payment evidence; 047 buyer capability status |
| PR #175 | `feat/rinovyx-product-image-upload` / `5e43574f687e6316b242ee1476aa6a8e8df19432` | 048 product images; 049 buyer receipt upload; 050 finance receipt review |

PR #174 and PR #175 are **not a clean parent/child stack**: comparing the observed PR #174 head to PR #175 head reports 131 commits ahead and 44 behind, with a diverged history. PR #175's declared base was an earlier buyer-checkout branch commit, not the current PR #174 head. Do not assume PR #175 contains the exact latest PR #174 implementation merely because its base branch has the same name.

### 6.2 Hybrid-revenue / commission-outbox lineage

The current PR #177 branch is `feature/rinovyx-hybrid-revenue-architecture`, observed at `c7f6ab093f926425d10f1df61841e370bb15dc75`. Its financial migration dependency map records an already allocated commission-outbox chain:
- 042: `rinovyx_commission_suspension_outbox`;
- 043–046: sequential outbox state, claim, lease-token and expired-lease recovery extensions.

The dependency-map baseline commit `eae0b5c3dc27dfaeec08649f63cdaf269ae73b39` was compared to the current PR #177 head: 55 commits ahead, 0 behind, and no migration-file changes. Therefore the map's 042–046 allocation remains applicable to the reviewed PR #177 branch.

**This conflicts directly with the product/buyer line's use of 042–046.** These are different branch histories, not merely duplicate numbers that can be safely fixed by changing one filename.

### 6.3 OFG-02 and subscription lineage

The OFG-02 branch contains these executable migration files:
- 047 `rinovyx_order_financial_snapshots` (blob `b7e51639ea0c813cbafe248134358e4ae448e058`);
- 048 `rinovyx_order_financial_evidence` (blob `bffdf9bf32f8414af4b0758817a4c683bd8748ef`);
- 049 `rinovyx_order_financial_consumer_provenance` (blob `aa670f31d33e92d77a91dcd2ee05cdb7ea9a4053`).

PR #180 adds migration 047 `rinovyx_subscription_billing_foundation` (observed in its branch; this collides with both PR #174's 047 and OFG-02's 047). PR #175's 048–050 also collide with OFG-02's 048–049. The PR #180 branch is 30 commits ahead and 10 behind its declared hybrid-revenue base at the time of comparison; it is not a clean fast-forward stack.

### 6.4 Disposition of the earlier proposed sequence

The earlier proposed sequence (042 capacity, 043 taxonomy, 044 commission, 045 net basis, 046 buyer checkout, 047–049 OFG-02, 050 buyer capability, 051–053 media/receipt/review, 054 subscriptions) was drafted without reconciling the hybrid-revenue branch's existing 042–046 outbox history and the actual diverged PR ancestry. It is **not validated** and is withdrawn. In particular, do not assume that 042–046 can be reused or renumbered without first deciding which complete migration lineage is the authoritative integration baseline.

### 6.5 Required next reconciliation procedure

1. Freeze all migration renames/renumbering and all rebases that would change migration ancestry.
2. Produce one recursive migration manifest from the exact intended integration base and every candidate source branch, recording full path, file hash, purpose, dependencies and source commit.
3. Identify duplicate numeric prefixes **and** duplicate migration identities/semantics; inspect migration runner ordering and applied-history behavior.
4. Resolve the product-capacity/taxonomy/commission/buyer chain against the hybrid commission-outbox chain. Do not drop or silently replace either chain.
5. Validate OFG-02's dependency on the exact order, receipt and commission schemas, including the approved DEC-OFG-03-01 rule that unknown financial values are never assumed to be zero.
6. Place buyer capability, media, receipt-review and subscription migrations only after their real table/function dependencies and security gates are proven.
7. Reconcile PR ancestry in a dedicated integration branch only after the migration manifest and dependency graph are approved. Then run migration syntax checks and disposable PostgreSQL integration tests against that single exact chain.
8. Keep every migration forward-only where it owns financial evidence. No production or private-demo database execution is included.

**Current disposition: migration integration is BLOCKED by cross-lineage conflicts and diverged PR ancestry. This is a documentation correction only. It authorizes no code migration, renumbering, database operation, role/grant/RLS change, backfill, merge, release or deployment.**


## 7. Forward-order correction — 2026-12-12

The active V1 integration snapshot exposed one additional, narrower ordering defect. The historical baseline at `8e94176ef9070f5dc2eca4197abf4da37dafd1ce` contains 36 migrations, including `030_rinovyx_daily_settlement_ledger` and `031_rinovyx_settlement_idempotency_guards`. The late-added `030_rinovyx_lead_conversion_tracking` was not part of that historical snapshot. Because its filename sorts before an already-applied migration 031, `node-pg-migrate` correctly refuses the upgrade.

The correction moves lead-conversion tracking to `055_rinovyx_lead_conversion_tracking`, after the active sequence through 054. The new migration uses idempotent column/index creation and a guarded constraint creation so a development database that may already contain the old schema change can safely record the forward migration. No previously applied migration body is rewritten.

The exact active source set contains 52 migration files: the 36-file historical baseline plus 16 later migrations (040–055, including the forward correction). The disposable PostgreSQL upgrade gate therefore expects 36 → 52, preserves every historical migration name, and checks that a second run is a no-op.

This correction addresses the late 030 ordering defect only. It does not resolve the separate cross-branch lineage conflicts described in Section 6, authorize migration execution against any persistent database, or approve a production release.
