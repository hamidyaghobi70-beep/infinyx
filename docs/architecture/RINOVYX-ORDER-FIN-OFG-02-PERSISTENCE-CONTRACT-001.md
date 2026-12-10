# RINOVYX OFG-02 — Additive Persistence Contract

- Document ID: `RINOVYX-ORDER-FIN-OFG-02-PERSISTENCE-CONTRACT-001`
- Revision: `R0.1.0`
- Status: `DESIGN DRAFT — NOT AN EXECUTABLE MIGRATION — NOT FOUNDER-APPROVED`
- Workstream: OFG-02 deterministic order calculation
- Implementation branch: `feature/rinovyx-ofg-02-calculation-engine`

## 1. Purpose and boundaries

Define a storage contract for persisting the output of the pure OFG-02 calculation kernel without changing the meaning of existing OFG-01 snapshots or the legacy order amount columns.

This document is a design artifact only. It contains no executable SQL and authorizes no migration execution, database access, RLS/grant changes, test execution, production access, backfill, consumer cutover, financial posting, merge, release or deployment.

## 2. Existing invariants that must remain true

1. Existing rows created with `legacy-subtotal-only-v1` remain immutable and retain their original values.
2. The migration 047 legacy validation branch must continue to require:
   - snapshot currency and exponent equal the order currency and exponent;
   - snapshot merchandise subtotal equal `orders.subtotal_minor_units`;
   - snapshot payable equal `orders.total_minor_units`;
   - discount, tax, shipping and other charge amounts are all zero;
   - the order is still draft when the snapshot is inserted.
3. The migration 026 equality constraint between `orders.subtotal_minor_units` and `orders.total_minor_units` remains intact in the initial OFG-02 design.
4. The order confirmation trigger continues to require one immutable financial snapshot before transition to confirmed.
5. Tenant identity is part of every parent/child relationship and every unique identity used for joins.
6. No historical snapshot is rewritten or backfilled.

## 3. Versioned header contract

The existing `rinovyx_order_financial_snapshots` row remains the immutable financial header. The next schema revision may add metadata columns, subject to review:

| Field | Proposed meaning | Requirement |
|---|---|---|
| `completeness` | Explicit completeness marker | OFG-02 rows must be `COMPLETE`; legacy rows retain legacy semantics |
| `discount_allocation_algorithm` | Stable algorithm identifier | Required for OFG-02 |
| `discount_stacking_policy_version` | Version of the applied stacking policy | Required when discounts are evaluated |
| `input_digest` | Digest of canonical calculation inputs | Required for reproducibility; digest format/algorithm to be fixed |
| `output_digest` | Digest of canonical calculation result | Required for integrity verification |
| `actor_user_id` | Authenticated actor who confirmed | Required if available from trusted server principal |
| `correlation_id` | Request/audit correlation identifier | Required |
| `created_at` | Database-owned creation time | Database generated |

OFG-02 header version label proposed by the compatibility plan: `ofg-02-deterministic-v1`. Final version name is not approved.

The existing amount columns map as follows:
- `merchandise_subtotal_minor_units`: merchandise gross before discounts.
- `discount_minor_units`: total allocated merchandise discounts.
- `tax_minor_units`: payable tax components only.
- `shipping_minor_units`: payable shipping components only.
- `other_charge_minor_units`: other payable components only.
- `payable_total_minor_units`: calculated customer payable amount.

The exact arithmetic invariant is:

`payable = merchandise gross - merchandise discounts + payable tax + payable shipping + payable other charges`

All values are non-negative integer minor units, within the existing OFG-01 supported bound, and use one explicit currency code and exponent.

## 4. Child evidence structures

The proposed additive schema contains three tenant-scoped child structures. Names below are logical names, not final SQL identifiers.

### 4.1 Item allocation evidence

One immutable row per snapshot/order-item pair:

- tenant ID;
- snapshot ID and order ID;
- immutable order item ID;
- gross merchandise amount;
- allocated discount amount;
- net merchandise amount;
- currency code and exponent;
- calculation version.

Required invariants:
- unique `(tenant_id, snapshot_id, order_item_id)`;
- each row references the same tenant/order as its header;
- gross = unit price × quantity from the frozen order-item evidence;
- discount is between zero and gross;
- net = gross − discount;
- sum of gross, discount and net rows reconciles exactly to the header;
- no child row may be updated or deleted after creation.

### 4.2 Charge component evidence

One immutable row per evaluated charge component:

- tenant ID;
- snapshot ID and order ID;
- stable component ID;
- kind: `tax`, `shipping` or `other`;
- state: `KNOWN_ZERO`, `KNOWN_NONZERO` or `NOT_APPLICABLE` for a complete persisted calculation;
- amount, nullable only for `NOT_APPLICABLE`;
- payable classification;
- currency code and exponent;
- evidence reference;
- policy/source version.

Required invariants:
- component identity unique within the snapshot;
- `KNOWN_ZERO` requires amount zero;
- `KNOWN_NONZERO` requires positive amount;
- `NOT_APPLICABLE` has no amount and cannot contribute to payable;
- all rows match header currency and exponent;
- UNKNOWN and CONFLICTED are never persisted as a completed snapshot;
- payable totals by kind reconcile exactly to the header totals;
- evidence and policy/source versions are mandatory where the kernel requires them.

**Open semantic decision:** whether multiple components of the same kind are permitted and how their identities/evidence are governed. The storage contract permits multiple distinct component IDs provisionally; this is not a tax or pricing policy approval.

### 4.3 Calculation audit evidence

One immutable record per completed calculation:

- tenant ID, snapshot ID and order ID;
- calculation version;
- discount stacking policy version;
- allocation algorithm version;
- canonical input digest and output digest;
- actor and correlation identifiers;
- database-owned timestamp.

The audit record must not store secrets or unnecessary customer personal data. Whether canonical input payloads are retained in full or only as digests remains an explicit privacy/forensic decision; a digest alone is not a substitute for the frozen order-item and component evidence.

## 5. Atomic confirmation contract

The future server transaction, after schema and access controls are separately approved, must:

1. Lock the draft order.
2. Load frozen order-item identities, quantities and unit-price snapshots within the same tenant transaction.
3. Load only trusted, explicit, effective discount instructions; reject missing or ambiguous policy inputs.
4. Load explicit tax, shipping and other component evidence; do not translate absence into zero.
5. Call the pure calculation kernel.
6. Validate the returned arithmetic and currency/exponent against the locked order.
7. Insert the immutable header and every child evidence row.
8. Insert the calculation audit record.
9. Transition the order to confirmed only after all evidence has been inserted and validated.
10. Append the security audit event and commit.

Any failure rolls back the complete transaction and leaves the order draft. A retry after a committed confirmation must read the existing immutable snapshot; it must not create a second snapshot.

## 6. Legacy compatibility and consumers

- Legacy order columns remain equal under migration 026 and current writers.
- The OFG-02 payable total is stored in the immutable snapshot, not copied into the legacy `orders.total_minor_units` column during this phase.
- Order read APIs may expose the snapshot payable only after the storage/validator version branch is deployed and independently verified.
- Payment receipt, commission, billing, ledger and settlement consumers remain unchanged in this work package. They must not silently switch to OFG-02 amounts.
- The current payment receipt path reads `orders.total_minor_units`; that mismatch requires a separate consumer compatibility decision before OFG-02 financial values can become receipt-authoritative.

## 7. Access-control gate

The design intentionally does not define executable RLS policies, grants, ownership changes or SECURITY DEFINER functions for new child tables. Each new table requires separate Founder authorization for:
- RLS enablement and FORCE behavior;
- tenant isolation policy predicates;
- least-privilege application-role grants;
- function ownership, search_path and execute privileges, if any;
- negative cross-tenant and unauthorized mutation tests.

No existing table's RLS or grants may be changed under this document.

## 8. Migration sequencing

1. Finalize logical schema and exact reconciliation rules.
2. Obtain the separate access-control authorization.
3. Prepare a forward-only additive migration draft; do not edit migration 047 in place.
4. Review migration 026 and 047 dependencies, trigger ordering, FK/unique constraints and rollback posture.
5. Obtain separate authorization for synthetic non-production test execution.
6. Apply and verify only in disposable/non-production environments under that authorization.
7. Keep OFG-02 confirmation disabled pending independent audit and separate cutover approval.

## 9. Open decisions — no silent defaults

- Currency denomination and toman/IRR representation.
- Tax jurisdiction, rates, inclusive/exclusive treatment, exemptions and evidence source.
- Shipping taxability and classification.
- Meaning and permitted categories of other charges.
- Discount stacking and eligibility policy, including whether the proposed largest-remainder allocation is accepted as policy.
- Treatment of zero-value, fully discounted and non-payable orders.
- Canonical digest algorithm and serialization format.
- Whether any receipt/commission consumer is later authorized to read the new snapshot.

These decisions must be explicit and versioned before a production financial path exists.

## 10. Disposition

`DESIGN DRAFT — NOT FOUNDER-APPROVED — NOT AN EXECUTABLE MIGRATION — NOT VERIFIED — NO CUTOVER`.
