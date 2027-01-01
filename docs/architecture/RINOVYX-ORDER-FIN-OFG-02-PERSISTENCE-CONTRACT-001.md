> **JANUARY 2027 SUPERSESSION NOTICE — DOWNSTREAM FINANCIAL CONSUMERS.** This OFG-02 persistence contract is a non-approved technical design. Its snapshot/evidence concepts may remain useful, but it does not implement the January seller-paid 7% commission-at-acceptance flow and must not preserve the legacy buyer-receipt prerequisite as the commission trigger. A complete discounted-merchandise snapshot is necessary but not sufficient; the commission assessment validator and consumer contract need a separate reviewed cutover. See draft [PR #429](https://github.com/hamidyaghobi70-beep/infinyx/pull/429).

# RINOVYX OFG-02 — Additive Persistence Contract

- Document ID: `RINOVYX-ORDER-FIN-OFG-02-PERSISTENCE-CONTRACT-001`
- Revision: `R0.3.0`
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


## 11. Exact transaction ordering — preferred design for review

The exact-head audit confirms that the existing snapshot validator is an immediate BEFORE INSERT trigger. The preferred design to allow complete child evidence to be visible to that validator without mutating the immutable header is:

1. Begin the existing authenticated tenant transaction and set tenant context through the established transaction wrapper.
2. Lock the draft order and load its persisted order-item snapshots.
3. Load versioned discount evaluation and complete charge evidence; reject unavailable, incomplete or conflicted results.
4. Calculate the complete result and pre-generate the immutable `snapshot_id`.
5. Insert item-allocation, discount-evidence, per-item discount-allocation, charge-component and calculation-audit rows using that `snapshot_id`.
6. Their composite foreign keys to `(tenant_id, snapshot_id)` must be explicitly `DEFERRABLE INITIALLY DEFERRED`; the referenced header key itself remains a valid non-deferrable unique key. All order/order-item foreign keys must still enforce tenant and aggregate identity.
7. Insert the immutable snapshot header last. Its version-aware BEFORE INSERT validator can now inspect all child rows already present in the same transaction and reconcile them before accepting the header.
8. Transition the order from draft to confirmed only after the header insert succeeds.
9. Append the security audit event and commit. Deferred foreign keys are checked at commit; any failure rolls back all child evidence, header and status transition.

This ordering is a design proposal, not verified database behavior. It must be proven in a disposable PostgreSQL test against the actual schema and trigger definitions before acceptance. If PostgreSQL constraint/trigger semantics or the final FK graph do not support this ordering safely, stop and design a deferred finalization validator instead. Do not weaken immediate legacy protections or add a mutable completion update.

## 12. Additional immutable evidence required for reproducibility

The initial child model needs a separate representation for the discount instruction and its allocation. A single aggregate discount amount on each item-allocation row is not enough to reproduce multiple ordered discount passes.

Proposed logical structures (names remain non-final):

### 12.1 Discount evaluation evidence

One row per evaluated discount:
- tenant, order and snapshot identity;
- immutable discount ID;
- fixed amount in canonical minor units;
- stacking position;
- policy version;
- source/evaluation evidence reference;
- currency and exponent.

A successful no-discount evaluation must still be represented by an explicit evaluation provenance record, or by a versioned audit record that unambiguously attests the successful evaluation and its evidence reference. Absence of discount rows alone must never mean “no discount.”

### 12.2 Per-item discount allocation evidence

One row per discount/order-item pair evaluated by the policy:
- tenant, order and snapshot identity;
- discount ID and immutable order-item ID;
- eligibility outcome;
- allocated minor-unit amount (zero is allowed only as an explicit allocation result);
- deterministic allocation algorithm/version.

The validator must reconcile each discount's allocations to its fixed discount amount and eligible scope, and reconcile the sum of per-discount allocations to the aggregate discount on each item-allocation row. The exact representation of ineligible items (explicit false row versus a separately frozen eligibility-set record) remains to be selected and versioned.

### 12.3 Item allocation reconciliation

The item-allocation structure remains one row per snapshot/order-item. It stores gross, aggregate allocated discount and net merchandise. Its unique key must prevent duplicate allocation for the same item. Exact reconciliation:
- gross equals frozen unit price × quantity;
- item discount equals the sum of its discount-allocation rows;
- net equals gross minus item discount;
- aggregate gross/discount/net exactly equals the snapshot merchandise subtotal/discount/net.

### 12.4 Charge component reconciliation

Persist every evaluated charge component, including explicit non-payable components and explicit NOT_APPLICABLE states. Only components classified payable contribute to the corresponding header amount. UNKNOWN/CONFLICTED and missing required component kinds reject a COMPLETE snapshot. Duplicate component IDs are rejected. Whether multiple different components of the same kind are allowed remains a policy/schema decision.

### 12.5 Calculation audit evidence

The audit evidence should retain algorithm/policy versions, source provenance references, canonical input/output digests, actor, correlation ID and database-owned timestamp. Digest algorithm, canonical serialization, retention of any full input payload and privacy minimization must be decided before implementation; a digest is not a substitute for the normalized immutable child evidence.

## 13. Exact-head source-audit constraints

The source audit in `RINOVYX-ORDER-FIN-OFG-02-SOURCE-AUDIT-001.md` establishes these additional hard constraints:

- Migration 026's deferred order/item consistency checks require the legacy subtotal to remain equal to the gross sum of item lines, and legacy total to remain equal to subtotal. Do not write OFG-02 discounted payable into either legacy column.
- Migration 047 currently compares both snapshot merchandise subtotal and payable to those legacy columns before its legacy-version check. A forward-only version-aware validator is mandatory; preserve all legacy-version checks unchanged.
- Migration 041 receipt validation and the current receipt endpoint use `orders.total_minor_units`; the current commission router also uses that legacy column. Neither consumer is compatible with a divergent OFG-02 payable or net merchandise base yet.
- The current order GET/list may expose snapshot payable when present. This creates a split-read risk if the new snapshot is introduced before the other consumers are migrated. Keep the OFG-02 confirmation path disabled until a coordinated, separately approved consumer design exists.
- The current TypeScript orchestrator does not itself create a database transaction. A concrete repository adapter must use the same live tenant-authorized transaction for every read and write and must be verified with PostgreSQL integration tests.

## 14. Open design and Founder decision register

No defaults are selected by this revision:
- canonical currency/display denomination and exact toman/IRR conversion snapshot;
- discount stacking, eligibility, caps, precedence and the accepted discount-allocation policy;
- tax jurisdiction, rates, exemptions, inclusive/exclusive treatment and evidence provider;
- shipping source, charge policy and taxability;
- allow-list and applicability of other charges;
- multiple components per kind and ineligible discount allocation representation;
- zero/fully-discounted/non-payable order acceptance across receipt and commission domains;
- digest algorithm, canonical serialization and audit payload retention;
- final header/child FK and trigger mechanism after disposable PostgreSQL proof;
- order read, payment receipt and commission consumer compatibility and their separate cutover gates.

Earlier draft documents that proposed a canonical IRR/toman conversion are not a substitute for a current explicit Founder/legal/accounting decision. The implementation must continue to reject implicit conversion.

## 15. Current disposition

`DESIGN DRAFT R0.2.0 — NOT FOUNDER-APPROVED — NOT AN EXECUTABLE MIGRATION — NOT DATABASE-VERIFIED — NO API INTEGRATION — NO CUTOVER`.


## 16. Composite identity and commit-time integrity requirements

The final schema must use tenant- and aggregate-scoped keys rather than relying on globally unique UUIDs alone:

- Every child row carries `tenant_id`, `order_id` and `snapshot_id`.
- Child-to-order FK references `(tenant_id, order_id)`.
- Child-to-snapshot FK references the existing unique `(tenant_id, snapshot_id)` key and is `DEFERRABLE INITIALLY DEFERRED` if the child-before-header approach is selected.
- Item allocation rows must reference the exact order item belonging to the same tenant and order. Migration 026 currently exposes a global `order_item_id` primary key but no declared composite unique key on `(tenant_id, order_id, order_item_id)`; the additive migration design must add the necessary composite unique key before child FKs rely on it, or use an equally strong trigger-enforced alternative.
- Discount-allocation rows reference both their discount-evidence parent and item-allocation parent using composite keys.
- Unique constraints reject duplicate item allocations, discount identities, discount/item pairs, charge component IDs and calculation audit records.
- All monetary columns use bounded integer minor units and exact SQL numeric reconciliation; no floating-point or unchecked bigint overflow is permitted.

The migration design must explicitly review FK deferrability, constraint trigger firing order, row-lock ordering, RLS visibility during validator execution and security-definer ownership/search_path. A migration-owner or SECURITY DEFINER function must not be assumed to bypass or correctly observe forced RLS without exact PostgreSQL proof.

## 17. Confirmation retry and idempotency semantics

The future confirmation service must serialize on the order row lock and use the order's immutable snapshot as the idempotency anchor:

- If the locked order is draft and no snapshot exists, calculate and persist exactly one complete snapshot, then transition to confirmed in the same transaction.
- If the order is already confirmed and exactly one valid immutable snapshot exists, return that existing snapshot as a replay; do not recalculate or insert another snapshot.
- If the order is confirmed but the required snapshot is absent, duplicated or invalid, fail closed as an invariant violation.
- If the order is fulfilled/cancelled or otherwise not confirmable, return a conflict without writes.
- Concurrent requests must serialize through the same order lock; the unique tenant/order snapshot key is the final duplicate guard.
- If the client loses the response after commit, retrying the same order must return the committed snapshot, not create a second one.

This replay behavior is a future API contract. The current route's draft-only transition behavior has not been changed. It must be tested with concurrent synthetic PostgreSQL transactions after the migration and API scopes are separately approved.

## 18. Transaction authenticity and authorization

The application orchestration layer now accepts the real `TenantTransaction` type and verifies it through `getTenantTransactionContext(transaction, principal)`. Tenant identity comes from that trusted registry; a forged structural transaction or copied principal is rejected. The order ID is separately UUID-validated. All evidence ports receive the same transaction object.

This check authenticates the transaction/principal binding only. It does not grant the order operation permission. The future API caller must still enter through `runAuthorizedTenantOperation` with the appropriate order permission and use its transaction object for every evidence read and persistence write. The PostgreSQL repository must never call `pool.connect()` or open a second connection inside the operation.

**No database adapter, schema, RLS/grant, API route or confirmation behavior was changed by this design revision.**


## 19. Implemented additive schema candidate — migration 048

Migration source added at `migrations/048_rinovyx_order_financial_evidence.cjs` on the authorized non-production branch. It is forward-only and does not edit migrations 026, 041 or 047.

The five child evidence tables are:
1. `rinovyx_order_financial_item_allocations`
2. `rinovyx_order_financial_discount_evaluations`
3. `rinovyx_order_financial_discount_allocations`
4. `rinovyx_order_financial_charge_components`
5. `rinovyx_order_financial_calculation_audit`

The migration adds nullable OFG-02 metadata to the existing snapshot header and a tenant/order/snapshot composite unique key. It also adds the composite order-item identity required by item allocation foreign keys. Child-to-header foreign keys are `DEFERRABLE INITIALLY DEFERRED`; discount allocation rows reference both their discount evaluation and item allocation. Evidence rows are inserted before the header; the versioned BEFORE INSERT validator reconciles them before accepting the header.

The validator retains the `legacy-subtotal-only-v1` branch's currency, draft-state, subtotal/payable equality and zero-component requirements. OFG-02 is accepted only with the explicit `ofg-02-deterministic-v1` version, COMPLETE marker, supported allocation algorithm, explicit discount evaluation, one allocation outcome per discount/item pair, item/discount/charge reconciliation and exactly one audit row. Unknown/conflicted component states cannot be persisted as a completed snapshot.

RLS is enabled and forced on each of the five new child tables. Each receives a tenant-context policy and `infinyx_app` receives SELECT/INSERT only; PUBLIC privileges and app-role UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER privileges are revoked. No existing-table RLS or grants are altered.

The audit digest columns are deliberately opaque strings: this migration does not choose a canonical digest algorithm or serialization format, which remains an open policy/technical decision. It also does not set tax, shipping, discount eligibility, currency conversion or charge policy.

## 20. Disposable PostgreSQL verification status

Added `test/security/rinovyx-ofg02-persistence.integration.test.ts` and workflow `.github/workflows/rinovyx-ofg-02-postgres.yml`. The workflow provisions an ephemeral PostgreSQL 16 service, creates a non-superuser/no-BYPASSRLS application role, checks migration syntax, applies the complete migration chain and runs the legacy snapshot and OFG-02 persistence/RLS tests.

The first workflow attempt failed at JavaScript syntax validation because a duplicated trailing fragment remained in the migration file. The fragment was removed; the current migration file is 502 lines and ends at the forward-only `exports.down` guard. A fresh workflow run is pending. No migration has yet been applied successfully and no database/RLS test result is claimed.

The OFG-02 integration fixture exercises child-before-header insertion, one synthetic discount with item allocation, explicit NOT_APPLICABLE tax/shipping/other states, header reconciliation, five-table RLS/grant catalog checks and mutation rejection. Passing status must be taken only from the latest completed GitHub Actions run.

**Disposition: MIGRATION SOURCE IMPLEMENTED — DATABASE APPLICATION AND INTEGRATION VERIFICATION PENDING — NO API INTEGRATION OR CUTOVER.**


### PostgreSQL persistence encoding note

The immutable discount-evaluation evidence table stores its finite status enum as constrained text: `evaluated_none` or `evaluated_with_discounts`. Both states require a non-empty evidence reference.
