# RINOVYX OFG-01 / OFG-02 — Evidence Integrity Review

**Status:** READ-ONLY DESIGN AUDIT — NOT APPROVED FOR MERGE OR DATABASE EXECUTION  
**Reviewed:** 2026-12-10  
**OFG-01 source branch:** `feature/rinovyx-ofg-01-financial-snapshot`  
**OFG-01 inspected head:** `2256b395dec6e8ee836e96af730d30c8ae769a70`  
**OFG-02 source branch:** `feature/rinovyx-ofg-02-calculation-engine`  
**OFG-02 inspected head:** `69a69fc1159db6124017a46d76ac8e0943589101`

## 1. Exact migration artifacts inspected

| Migration | Blob SHA | Purpose |
|---|---|---|
| `047_rinovyx_order_financial_snapshots.cjs` | `b7e51639ea0c813cbafe248134358e4ae448e058` | Immutable order financial snapshot header and legacy subtotal-only path |
| `048_rinovyx_order_financial_evidence.cjs` | `bffdf9bf32f8414af4b0758817a4c683bd8748ef` | Item allocations, discount evaluation/allocation, charge components, calculation audit, OFG-02 validation |
| `049_rinovyx_order_financial_consumer_provenance.cjs` | `aa670f31d33e92d77a91dcd2ee05cdb7ea9a4053` | Receipt and commission-assessment snapshot provenance |

The three files are from the OFG-02 calculation-engine branch. Migration 047 is byte-identical to the OFG-01 source artifact identified in the earlier blob inventory. This review does not establish that the OFG-02 branch has been safely reconciled with the buyer/media, hybrid settlement, or subscription lineages.

## 2. Verified contract and dependency order

The source code establishes the following dependency sequence:

1. Existing tenant/order/order-item and payment-receipt/commission-assessment tables must exist.
2. Migration 047 creates the immutable financial snapshot header and the order-confirmation guard.
3. Migration 048 adds the composite order-item identity, extends the snapshot header, creates evidence child tables, and replaces the snapshot validator with the OFG-02 completeness/reconciliation validator.
4. Runtime must insert the evidence child rows first (item allocations, discount evaluation and allocations, charge components, calculation audit), then insert the snapshot header. The child foreign keys to the header are deferred, while child-table insert triggers reject adding evidence after the header exists.
5. The header's BEFORE INSERT validator reconciles item-level gross/discount/net totals, discount evidence, charge evidence, calculation audit, currency and the final payable amount.
6. Migration 049 adds financial-snapshot and calculation-version provenance to payment receipts and commission assessments. A new OFG-02 commission assessment requires a COMPLETE snapshot and a matching receipt for the same snapshot, plus item-level net-merchandise reconciliation.

**Runtime transaction requirement:** steps 4–5 must be performed atomically in one database transaction. If evidence rows are committed without the header, the deferred foreign keys should reject the transaction; if the header is inserted before the evidence rows, the insert guard/validator prevents later completion. This exact write order and rollback behavior need an integration test against the pinned PostgreSQL version and actual transaction wrapper.

## 3. Important integrity gap — evidence authenticity is not independently established

Migration 048 grants `SELECT, INSERT` on all five evidence tables directly to `infinyx_app`. The insert guard checks tenant context and that the snapshot header does not yet exist. The snapshot validator checks internal arithmetic and consistency. The migration does not establish an independent evidence-verifier/creator role, signed attestations, or a database-verifiable link from `evidence_ref` to an authoritative discount, tax, shipping, or other-charge source.

Consequently, a database client operating with the ordinary application role can submit internally consistent but fabricated evidence rows—for example, a `KNOWN_ZERO` charge component with an arbitrary non-empty `evidence_ref`, or a discount evaluation whose policy/version and allocations are self-consistent but not independently authenticated. Immutability preserves the submitted record; it does not prove that the record was true when submitted.

This is a **merge blocker for any financial activation**. Before this evidence can authorize order completion, receipt matching, or commission assessment, define and test a trust boundary that authenticates the source of each financial fact. At minimum, assess a constrained database-owned writer/verifier or an equivalent independently authenticated service identity; ordinary app-role direct INSERT should not be treated as proof of evidence authenticity. Do not implement a privilege change in this audit-only branch.

## 4. Additional integrity gap — draft order items remain mutable after snapshot creation

Migration 026's `enforce_order_item_draft_and_snapshot` trigger locks the parent order row and permits item changes whenever the order status is `draft`. OFG-01 migration 047 and OFG-02 migration 048 also lock the parent order row while validating a snapshot, so concurrent writes serialize. However, the item guard does not check whether an immutable financial snapshot already exists. The snapshot is created while the order remains draft, and the order-confirmation guard only checks that a snapshot exists; it does not re-run the item/evidence reconciliation.

Therefore, after a valid snapshot has been inserted but before the order is confirmed, an ordinary permitted item update/delete/insert can change the draft order's item set while leaving the immutable snapshot and its evidence unchanged. The order may then be confirmed against stale financial evidence. This is a verified lifecycle gap, not merely an untested concurrency concern.

**Required correction before financial activation:** make snapshot creation freeze the draft order's item set, or otherwise enforce a transactionally safe one-way transition that prevents any order-item mutation after a snapshot exists. The order-confirmation path must also prove that the immutable snapshot still matches the exact item set and totals being confirmed. Add negative tests for item INSERT/UPDATE/DELETE after snapshot creation and a race test that interleaves snapshot creation, item mutation and order confirmation. Do not implement the correction in this documentation-only branch.

## 5. DEC-OFG-03-01 compatibility

The code has a useful distinction between:
- legacy subtotal-only snapshots, which require discount, tax, shipping and other-charge fields to remain zero and keep legacy semantics limited to subtotal; and
- OFG-02 snapshots, which require explicit discount evaluation evidence and explicit tax, shipping and other-charge component rows.

The charge component states distinguish `KNOWN_ZERO`, `KNOWN_NONZERO`, and `NOT_APPLICABLE`; `NOT_APPLICABLE` requires a null amount and non-payable status. The OFG-02 validator requires at least one component row for each of tax, shipping and other, and reconciles payable component amounts to the header.

However, these controls establish structural completeness, not the truth or authority of the supplied state. The authenticity gap in section 3 means the database currently cannot distinguish a genuinely verified zero from an unsupported assertion of zero. Under DEC-OFG-03-01, unknown must remain unknown and must never be converted to zero merely to satisfy snapshot validation.

## 6. Additional checks required before an integration branch can be considered

- Verify the snapshot-to-confirmation item freeze described in section 4, including all INSERT/UPDATE/DELETE paths and concurrent transactions.
- Test the required evidence-first/header-last sequence, deferred foreign-key failure, rollback on each child insert failure, duplicate evidence, missing evidence, cross-tenant IDs, mismatched currency/exponent, arithmetic overflow/bounds, and replay attempts.
- Verify that snapshot immutability and all child evidence immutability hold for the actual application role, table owner, migration role and any bypass roles; include negative tests for TRUNCATE and trigger/constraint bypass privileges.
- Verify the ownership and EXECUTE grants of all SECURITY DEFINER functions after migrations 047–049. A fixed search_path is present in the reviewed functions, but ownership and role separation must be proven from the resulting database catalog, not inferred from the migration source.
- Verify the receipt and commission trigger interactions against the exact hybrid/settlement migration lineage. Migration 049 changes the receipt validator and adds a commission-assessment trigger; those changes must be reconciled with the existing receipt and commission trigger definitions before any merge.
- Verify the legacy receipt compatibility path and historical commission assessment behavior with representative pre-OFG data. The migration intentionally allows null provenance for legacy receipts/assessments, while new commission assessments require snapshot provenance.
- Run the complete up path on a disposable database assembled from the selected canonical lineage. Do not use a connected demo or production database for this audit.

## 7. Migration disposition

| Migration | Current disposition | Reason |
|---|---|---|
| 047 snapshot header | Keep as OFG-01 foundation; integrate only after lineage selection | Defines the legacy snapshot contract and confirmation guard |
| 048 OFG-02 evidence | Defer financial activation; require authenticity design and transaction/race tests | Structural consistency is present, but source authenticity is not independently established |
| 049 consumer provenance | Defer until receipt/commission trigger and privilege reconciliation | Changes existing financial consumer validation and requires same-snapshot proof |

No migration was renamed, renumbered, edited, or executed during this review. No database was queried. No PR was merged and no service was deployed.

## 8. Decision

**OFG-01/OFG-02 integration remains blocked.** The next engineering task is a design/test-only review of the evidence writer trust boundary and order-item freeze/concurrency behavior, followed by a full cross-lineage trigger/privilege reconciliation. The previous global migration sequence remains withdrawn. This document is not an execution plan or merge authorization.
