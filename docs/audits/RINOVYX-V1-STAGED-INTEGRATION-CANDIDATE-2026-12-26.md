# RINOVYX V1 staged integration candidate — 2026-12-26

## Candidate boundary

This branch is an isolated, draft integration candidate based on the verified PR #369 head and combines the V1 changes from PRs #369, #370, #371 and the scope correction prepared in PR #379.

## Ordered migrations

1. `201_rinovyx_runtime_oidc_session_acl.cjs` — runtime OIDC/session ACL boundary.
2. `202_rinovyx_fee_wording_policy_v6.cjs` — V1 seller fee terms and the eight-category policy, with the compatible database guard.
3. `203_rinovyx_deposit_refund_event_chronology.cjs` — append-only refund initiation/completion chronology.
4. `204_rinovyx_deposit_buyer_contact_disclosure_gate.cjs` — buyer-contact disclosure after accepted terms and verified deposit.

## V1 policy invariants

- RINA is the only active V1 assistant; buyer/seller companions remain outside V1.
- The 7% RINOVYX fee applies to the eight currently approved V1 categories.
- Future categories require a separately approved, versioned policy, registered rate, updated terms and valid seller acceptance.
- Seller collects the remaining 93% directly from the buyer; RINOVYX does not take custody of that amount.
- Actual revenue recognition remains gated by independently reconciled `deposit_verified`.
- Refunds remain append-only, separately authorized and subject to legal buyer rights.
- The category-rate guard preserves the historical universal policy family and allows the new V1 family only for the eight enumerated category codes at exactly 700 basis points.

## Explicit exclusions

- No merge to main, deployment, live database migration, payment activation, SMS or paid infrastructure.
- PR #377 visual design branch is not imported. Its base branch is 146 commits ahead of the integration baseline and requires a separate ancestry/file-level reconciliation before UI integration.

## Verification

This branch must pass full CI, Core Engine, Browser E2E and historical PostgreSQL migration rehearsal on its exact combined head. The candidate is not approved for merge until those checks and the design reconciliation are complete.
