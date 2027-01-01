# RINOVYX Unassociated Branch Triage — Batch 01

- Date: 2027-01-01
- Repository: `hamidyaghobi70-beep/infinyx`
- Main baseline: `63b89f271712f54850e4ce90882323323b33a92e`
- Source inventory: `RINOVYX-REPOSITORY-INVENTORY-SNAPSHOT-2027-01-01.md`
- Scope: first-pass analysis of selected branches with no PR head association in the snapshot. This is not the full semantic audit of all unassociated branches.

## Snapshot finding

The 2027-01-01 inventory contains 512 branches. Of these, 121 have no associated PR head branch in the captured PR pages. One is the expected `main` branch, leaving **120 non-main branches without a PR association**.

A missing PR association does not mean the branch is stale, duplicate, safe to delete, or irrelevant. Each branch requires ancestry, tree, unique-file, test, and product-decision review.

## Selected branch comparisons against main

| Branch | Compare result | Files | Initial classification | Required handling |
|---|---|---:|---|---|
| `work/rinovyx-unlimited-catalog-20270101` | 7 commits ahead, 0 behind; head `63f172af2e445d2ed7f6605397750c7e2f2a222c` | 7 | HIGH-PRIORITY IMPLEMENTATION CANDIDATE; CI BLOCKED | Commercial no-cap direction matches the approved decision, but current branch is not safe to merge. Fix TypeScript syntax and replace unbounded full-catalogue reads with bounded pagination/resource controls. |
| `feat/rina-unified-intelligence-fabric-20270101` | 3 commits ahead, 0 behind | 3 | DESIGN CANDIDATE | Adds a RINA unified intelligence architecture document and roadmap changes. Review for alignment with the current separate RINA Seller / RINA Marketplace scopes, privacy boundaries and V1 priority. Do not treat as implementation. |
| `product/rinovyx-instagram-growth-os-20261231` | 1 commit ahead, 2 behind; diverged | 1 | SUPERSEDED PRODUCT DIRECTION / PRESERVE | Describes an Instagram-first SaaS pivot that excludes marketplace commerce. This conflicts with the later approved V1 seller storefront + marketplace direction. Preserve as historical decision evidence; do not merge or use as current product truth. |
| `work/rinovyx-pg17-rehearsal-20261231` | 2,196 commits ahead, 13 behind; diverged | 300 (compare API cap) | HIGH-DIVERGENCE / DEEP AUDIT REQUIRED | Contains broad code, workflow, finance, product, migration and test changes, including branch-only migration candidates beyond main's migration 201. It also includes older buyer-paid fee/deposit and delivery-era material. Do not merge as a unit or infer migration application. |
| `feat/rinovyx-private-product-images-20261213` | 3,196 commits ahead, 37 behind; diverged | 300 (compare API cap) | HIGH-DIVERGENCE / DEEP AUDIT REQUIRED | Large historical branch with private-image, security, product and migration material. Compare results are capped and do not prove the branch's full unique contribution. Preserve; inspect by subsystem and commit ancestry. |
| `feat/rinovyx-opportunities-performance` | 1,037 commits ahead, 37 behind; diverged | 224 | HIGH-DIVERGENCE / DEEP AUDIT REQUIRED | Broad historical implementation and architecture set. Do not merge wholesale; identify independently reusable modules and their exact source/test evidence. |
| `feat/rinovyx-buyer-payment-evidence` | 1,600 commits ahead, 37 behind; diverged | 285 (compare API cap) | FINANCIAL HISTORY / HIGH-DIVERGENCE | Contains broad marketplace/finance lineage. Buyer-paid fee and deposit assumptions may conflict with current seller-liable commission. Preserve evidence and inspect targeted commits/files only. |
| `work/rinovyx-podcast-studio-master-reference-20261230` | 2 commits ahead, 2 behind; diverged | 2 | CREATIVE DOCUMENT CANDIDATE | Adds podcast studio README and EP01 scene reference. Preserve and compare against the latest founder-approved NEONVERSE master documents; do not merge without checking supersession and exact asset references. |

## Focus review — unlimited catalogue branch

### Why it matters

The branch implements the approved commercial decision that the seller should not face a fixed product-count entitlement. It removes the old 50-product default / 100-product pilot allowance from the seller product flow.

### Exact evidence

- Head: `63f172af2e445d2ed7f6605397750c7e2f2a222c`
- Parent of the seven-commit branch sequence: current main `63b89f271712f54850e4ce90882323323b33a92e`.
- Changed paths:
  - `public/index.html`
  - `src/api/rinovyx-store-router.ts`
  - `src/core/rinovyx-seller-store-capability.ts`
  - `src/subscriptions/product-capacity.ts` (removed)
  - `test/api/rinovyx-store-router.test.ts`
  - `test/core/rinovyx-seller-store-capability.test.ts`
  - `test/subscriptions/product-capacity.test.ts` (removed)
- Push CI run `53114577627`: failed. PostgreSQL historical migration upgrade and dependency security audit succeeded; the Ubuntu/Windows/macOS verification jobs, PostgreSQL RLS integration and Keycloak OIDC/BFF interoperability failed.
- Browser E2E run `53114577595`: succeeded. This does not override the failed CI matrix.

### Confirmed blocker

The Ubuntu Node 22 verification log reports TypeScript parse errors in `src/core/rinovyx-seller-store-capability.ts` beginning at line 466, including an unterminated template literal. The patch that removed `LIMIT 100` from the Core capability SQL query also removed the comma separating the SQL argument from the query values array. This is a compile-time blocker, not a speculative concern.

### Design gap after syntax repair

The branch removes the fixed `LIMIT 100` from both the API route and Core capability catalogue queries. The new UI copy says the catalogue is unlimited and technical stability limits still apply, but the branch does not add a cursor/page-based retrieval contract or bounded page-size tests.

The approved rule is **no commercial product-count cap**. It does not require unbounded database reads or unbounded response payloads. The safe implementation should:
- keep product count commercially uncapped;
- add deterministic cursor/keyset pagination, using a stable order such as `created_at, product_id`;
- enforce a technical maximum page size and response-byte budget, not a lifetime product-count entitlement;
- expose continuation metadata and make the seller UI load additional pages;
- ensure archive/include-archived paths use the same bounded pagination contract;
- add API/Core tests for page boundaries, stable ordering, duplicate/omitted records, tenant isolation, archived products and large catalogues;
- retain image/file/abuse/storage resource controls separately from product count.

**Disposition:** preserve the branch as a high-priority candidate, but do not merge or cherry-pick it as-is. The syntax defect and unbounded catalogue reads must be addressed in a reviewed implementation with exact-head CI green.

## Rules for the remaining 120 non-main branches

For every branch without a PR association:
1. Fetch the exact branch head SHA and compare it with the current main SHA.
2. Inspect commit ancestry and all unique commits; do not rely only on branch names or ahead/behind counts.
3. Enumerate its complete tree and unique paths; compare files against main and other branches.
4. Identify associated issues, prior PRs, closed PRs, and descendants even if no current head association exists.
5. Classify product assumptions against the latest founder-approved decisions.
6. Inspect source, migrations, tests and workflows; verify exact-head CI where applicable.
7. Assign one disposition: candidate PR, merge into an existing PR, extract selected files/commits, preserve as historical, superseded, or safe-to-archive after evidence.
8. Record the reason, exact SHA, dependencies, tests and reviewer evidence before any destructive cleanup.

No branch in this batch was deleted, modified, or merged. No product or database changes were made.
