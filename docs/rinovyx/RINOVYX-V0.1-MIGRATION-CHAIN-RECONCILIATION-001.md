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
