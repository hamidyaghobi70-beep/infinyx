# RINOVYX PR Triage Register — Batch 01

- Date: 2027-01-01
- Repository: `hamidyaghobi70-beep/infinyx`
- Live default-branch snapshot checked: `main` at `63b89f271712f54850e4ce90882323323b33a92e`
- Purpose: Record an evidence-backed first-pass disposition for priority open PRs. This is not the complete review of all open PRs or all branches.
- Preservation: No branch was deleted, no PR was closed or merged, and no product/runtime/database changes were made by this triage.

## Disposition vocabulary

- **KEEP / GOVERNANCE** — retain as a central project-control or policy record; review and merge only after final content/consistency review.
- **KEEP / TECHNICAL CANDIDATE** — potentially valuable implementation or test work; requires source-level review and exact-head CI.
- **HOLD / PRODUCT CONFLICT** — do not merge as-is because its product/financial assumptions conflict with newer founder-approved decisions.
- **HOLD / DEPENDENCY CHAIN** — do not retarget or merge independently; inspect its base/head relationship and validate the complete chain.
- **HOLD / CI BLOCKER** — exact current CI has a failure or required evidence is missing.
- **REVIEW REQUIRED** — scope identified, but detailed semantic/source review remains outstanding.

## Batch 01 — live PR snapshots

| PR | Head branch | Base | Changed files | Current state | First-pass disposition |
|---:|---|---|---:|---|---|
| #425 | `docs/rinovyx-intelligence-core-roadmap-20270101` | `main` | 6 | Open, Draft, mergeable; latest head `dc87d4430caa3e1250108f7327a1fd16c12b847d`; CI for this new head not yet returned | KEEP / GOVERNANCE. Control Center, inventory and first triage register anchor. Earlier head `81cb691...` had CI 9/9; do not transfer that result to the newer head. |
| #424 | `docs/rinovyx-strategic-coherence-principle-20270101` | `main` | 1 | Open, Draft, mergeable | KEEP / GOVERNANCE. Principle is compatible with ecosystem direction; verify against current Control Center and avoid duplicate authority. |
| #423 | `feat/rinovyx-global-buyer-wallet-commission-20270101` | `main` | 1 | Open, Draft, mergeable | KEEP / GOVERNANCE. Canonical target contract for global buyer identity and dual wallets; documentation only, not implementation. |
| #422 | `fix/rinovyx-core-engine-doc-reconciliation-20261231` | `main` | 11 | Open, Draft, mergeable; exact head `ee6d6a2ffdb8cdaa77f1ad92b2d8a6feb2497205`; CI run 53041687802 succeeded 9/9 | KEEP / TECHNICAL CANDIDATE. First-pass review completed: 11 changed files are documentation, tests and fixtures; no runtime source changed. Added coverage addresses malformed/competing IPC, disconnect/hang, detached child drain, real SIGTERM hard deadline and durable-COMMIT/lost-ack reconciliation. Docs accurately retain major limitations (trusted evaluator only; no OS sandbox; local plaintext SQLite; no descendant containment). Merge remains held for the PR's stated independent exact-head review gate. |
| #421 | `work/rinovyx-platform-fee-ledger-guards-20261231` | `main` | 14 | Open, Draft, mergeable | HOLD / PRODUCT CONFLICT. Follow-up to #420's buyer-paid platform-fee model. Guard/test work may contain reusable patterns, but must not be merged as-is or treated as seller commission implementation. |
| #420 | `work/rinovyx-platform-fee-accounting-v7-main-20261231` | `main` | 13 | Open, Draft, mergeable | HOLD / PRODUCT CONFLICT. Buyer-paid 7% fee payer/trigger conflicts with current approved seller-liable commission assessed at seller acceptance. Preserve as historical candidate; do not merge as-is. |
| #406 | `audit/rinovyx-health-assurance-20261231` | `main` | 1 | Open, Draft, mergeable | REVIEW REQUIRED. Health-assurance blocker register may be useful evidence; inspect findings and exact source references. |
| #405 | `docs/rinovyx-digital-content-commerce-20261231` | `main` | 1 | Open, Draft, mergeable | REVIEW REQUIRED. RINA digital-content commerce architecture; reconcile with current RINA Seller / RINA Marketplace scope and approval gates. |
| #401 | `docs/rinovyx-evidence-complete-engineering-documentation-20261231` | `main` | 12 | Open, Draft, mergeable; exact-head CI run 52951886917 failed (8/9 jobs successful; PostgreSQL Historical Migration Upgrade failed) | HOLD / CI BLOCKER. Contains useful engineering documentation standard and prior branch census, but its branch-only product-baseline discussion includes a superseded Instagram-first/no-marketplace pivot. Preserve and extract useful audit material; do not adopt conflicting product claims. Its branch inventory snapshot counted 484 branches, older than the 512-branch snapshot in #425. |
| #398 | `docs/rinovyx-intelligent-growth-ecosystem-20261231` | `main` | 4 | Open, Draft, mergeable | REVIEW REQUIRED. Long-term ecosystem/RINA vision; separate roadmap ideas from approved V1 scope and implemented capability. |
| #381 | `fix/rinovyx-v1-integration-candidate-20261226` | `fix/rinovyx-runtime-auth-acl-201b-20261226` | 34 | Open, Draft, mergeable | HOLD / DEPENDENCY CHAIN. Non-main base; includes migration candidates 202–204 and financial/deposit/order changes. Reconcile with newer commission, identity, wallet and order decisions before considering any part. |
| #382 | `fix/rinovyx-v1-ui-design-integration-20261226` | `fix/rinovyx-v1-integration-candidate-20261226` | 39 | Open, Draft, mergeable | HOLD / DEPENDENCY CHAIN. Depends on #381; large UI and visual integration set. Inspect visual assets, UX, runtime wiring and product conflicts as a chain. |
| #383 | `fix/rinovyx-marketplace-artwork-regression-20261226` | `fix/rinovyx-v1-ui-design-integration-20261226` | 20 | Open, Draft, mergeable | HOLD / DEPENDENCY CHAIN. Depends on #382; artwork and visual regression follow-up. Preserve assets and verify no palette/brand regressions. |
| #384 | `test/rinovyx-marketplace-artwork-coverage-20261226` | `fix/rinovyx-marketplace-artwork-regression-20261226` | 1 | Open, Draft, not mergeable | HOLD / DEPENDENCY CHAIN. Depends on #383; mergeability currently false. Inspect branch divergence and test value. |
| #385 | `fix/rinovyx-seller-canvas-specificity-20261226` | `fix/rinovyx-marketplace-artwork-regression-20261226` | 1 | Open, Draft, not mergeable | HOLD / DEPENDENCY CHAIN. Depends on #383; mergeability currently false. Small CSS fix; verify exact base/head and whether later descendants include it. |
| #386 | `fix/rinovyx-remove-remaining-green-success-colors-20261226` | `fix/rinovyx-seller-canvas-specificity-20261226` | 2 | Open, Draft, mergeable | HOLD / DEPENDENCY CHAIN. Descendant of #385; assess together with #385 and #387. |
| #387 | `fix/rinovyx-home-hub-light-lilac-canvas-20261226` | `fix/rinovyx-seller-canvas-specificity-20261226` | 2 | Open, Draft, mergeable | HOLD / DEPENDENCY CHAIN. Descendant of #385; assess together with #385 and #386. |

## Verified CI evidence

- PR #425: earlier head `81cb691933afa8d61403ceeb5b216014cf42ca36`; workflow run `53124223642`; all 9 jobs completed successfully. The register update created a newer head `dc87d4430caa3e1250108f7327a1fd16c12b847d`; no workflow run was returned for that newer head at the time of this update, so the earlier green result must not be reused as its CI evidence.
- PR #422: current head `ee6d6a2ffdb8cdaa77f1ad92b2d8a6feb2497205`; workflow run `53041687802`; all 9 jobs completed successfully across the same major verification categories.
- PR #401: current head `c77c0391355b351453bf278edb399c91a8dda7e8`; workflow run `52951886917`; PostgreSQL Historical Migration Upgrade failed; the other 8 jobs succeeded. Do not represent this PR as green.

A successful CI run is evidence for that exact commit and the jobs shown. It is not proof of product completeness, production readiness, or compatibility with newer founder-approved product decisions.

## PR #422 focused review notes

- All 11 changed paths were enumerated and their patches inspected. They are limited to Core Engine/security documentation, tests and test fixtures; no application runtime source or migration is changed.
- The new SQLite audit test performs the real COMMIT and injects a lost acknowledgement afterward, then reads the event back by ID and checks the same sequence. This is a useful deterministic ambiguous-commit regression test.
- Process-policy tests cover malformed progress messages, competing terminal candidates and a child that hangs after IPC disconnect. The fixture is trusted code and does not establish an OS security boundary.
- Shutdown tests exercise a real SIGTERM against a hanging startup fixture. The documentation explicitly distinguishes the test's injected exit path from production `process.exit` behavior and does not promise late cleanup after hard exit.
- The security documents correctly state that the evaluator is imported into the IPC-owning child process, that descendants are not contained, and that SQLite reference stores are local/plaintext without production key custody or tamper resistance.
- The PR description itself requires independent review of the exact head before merge. This pass is a first-party assistant review, not independent human approval; keep the PR Draft/unmerged until that gate is met.

## Key reconciliation findings

1. The current main SHA remains `63b89f271712f54850e4ce90882323323b33a92e`. No main update was observed during this pass.
2. PR #401 is valuable as an earlier evidence-standard and census source. Its branch inventory is an older snapshot (484 branches), and its baseline references older main `a7c57aac4e9d6e1abbbd1503fb55cbfa7f9bcf31`. Its prior Instagram-first/no-marketplace pivot is not the current founder-approved RINOVYX V1 direction and must not be copied forward as current truth.
3. PR #422 contains Core Engine and security-boundary documentation plus test changes. Its exact-head CI is green, but the actual changed tests and documented limits still require review; passing CI does not turn a trusted child-process evaluator into an OS sandbox.
4. PRs #420/#421 implement the old buyer-paid fee direction. The current approved model is seller-liable 7% commission on discounted merchandise total excluding tax and shipping, assessed once at seller acceptance. Preserve historical records; do not merge the buyer-paid flow as-is.
5. PRs #381–#387 form a dependency chain based partly on non-main branches. Their mergeability flags are not a substitute for ancestry, conflict, product-contract and test review. In particular #384 and #385 currently report `mergeable=false`.
6. PR #425's inventory is the newer repository-wide snapshot, but it does not yet replace semantic review of every branch or PR.

## Next required work

- Review all 221 currently open PRs in bounded batches, not just this priority set.
- For each PR, capture exact head/base SHA, changed paths, dependency/ancestry, product-contract compatibility, test evidence on the exact head, and a final disposition.
- Inspect branches with no associated PR separately; compare their trees and commit deltas with main and other branches.
- Reconcile and preserve unique material from PR #401 and other older audit branches without promoting superseded product assumptions.
- Build the V1 capability-to-source-to-migration-to-test-to-CI matrix before any broad merge or cleanup.
- Do not delete branches, close PRs, or merge financial/product changes until their unique value, dependencies and compatibility have been verified.
