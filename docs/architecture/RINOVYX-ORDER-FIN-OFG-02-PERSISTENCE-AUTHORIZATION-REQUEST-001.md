# RINOVYX OFG-02 — Persistence Migration Authorization Request

- Document ID: `RINOVYX-ORDER-FIN-OFG-02-PERSISTENCE-AUTH-001`
- Revision: `R0.1.0`
- Status: `FOUNDER AUTHORIZATION REQUEST — NOT APPROVED — NO MIGRATION IMPLEMENTED`
- Branch: `feature/rinovyx-ofg-02-calculation-engine`
- Parent evidence: `RINOVYX-ORDER-FIN-OFG-02-SOURCE-AUDIT-001`
- Related design: `RINOVYX-ORDER-FIN-OFG-02-PERSISTENCE-CONTRACT-001 R0.3.0`

## 1. Why authorization is required now

The calculation kernel, trusted evidence mapper and authenticated transaction-scoped orchestrator are implemented and verified by 49/49 synthetic tests. The next meaningful step requires a forward-only database schema migration and new-table access controls. These activities are outside the existing calculation/adapter CI approval and must not be inferred from it.

No migration file or database change is authorized by this request.

## 2. Exact proposed implementation scope

Prepare one forward-only migration, proposed number `048`, on the non-production OFG-02 branch.

### 2.1 Additive changes

- Add OFG-02 metadata columns to `rinovyx_order_financial_snapshots`, while preserving every existing row and amount.
- Add a composite unique key on `order_items(tenant_id, order_id, order_item_id)` if required by the final composite-FK graph.
- Create proposed immutable child tables for:
  1. Item financial allocations.
  2. Discount evaluation evidence.
  3. Per-item discount allocation evidence.
  4. Typed tax/shipping/other charge evidence.
  5. Calculation audit/provenance evidence.
- Use tenant/order/snapshot composite relationships, exact amount and currency constraints, unique identities, immutable update/delete guards and bounded integer arithmetic.
- Use a deferred child-to-snapshot FK only if the disposable PostgreSQL proof confirms the child-before-header transaction sequence.
- Evolve `validate_rinovyx_order_financial_snapshot()` forward-only with `CREATE OR REPLACE FUNCTION` if exact source review confirms the trigger binding and security attributes can be preserved.

### 2.2 Versioned validator requirements

- Preserve the `legacy-subtotal-only-v1` branch's existing behavior exactly.
- Add a separate `ofg-02-deterministic-v1` branch.
- The OFG-02 branch must reconcile the immutable header against every item, discount, allocation, charge and audit row.
- Require explicit complete evidence; missing, UNKNOWN, CONFLICTED, duplicated, orphaned, cross-tenant, cross-order or inconsistent evidence rejects insertion/confirmation.
- Keep `orders.subtotal_minor_units` and `orders.total_minor_units` equal to the gross item subtotal as required by migration 026.
- Do not rewrite migration 026, 041 or 047.
- Keep receipt, commission, billing, ledger, settlement and order API consumers unchanged. No OFG-02 confirmation route is enabled.

### 2.3 New-table RLS and grants — exact limit

For the new OFG-02 child tables only:
- Enable and FORCE RLS.
- Add tenant policy using the established `app.tenant_id` transaction context.
- Grant `SELECT, INSERT` to `infinyx_app` only where required.
- Revoke `UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER` and PUBLIC privileges as appropriate.
- Add negative cross-tenant visibility/insert tests and actual-role privilege inspection.

**No existing-table RLS or grants may be changed.** The existing snapshot table's current RLS/grants remain untouched. No role ownership changes, BYPASSRLS, broad grants or security weakening are included.

## 3. Proposed disposable PostgreSQL verification scope

Only after the migration source is reviewed, apply migration 048 to a demonstrably disposable, non-production PostgreSQL database populated solely with synthetic fixtures.

Required tests:
- Apply the complete migration chain through 048.
- Verify legacy OFG-01 snapshot insertion and immutability remain unchanged.
- Verify valid OFG-02 child-before-header insertion, deferred FK resolution and header validator reconciliation.
- Reject missing children, bad sums, invalid discount allocation, incomplete/unknown/conflicted charge states, duplicate/orphan/cross-tenant/cross-order rows, currency mismatch and overflow.
- Verify the draft order remains unconfirmed on any failure.
- Verify successful snapshot and order confirmation commit atomically in a database-level synthetic transaction.
- Verify child/header immutability and actual `infinyx_app` least-privilege grants.
- Verify RLS enabled and forced for each new table and that cross-tenant SELECT/INSERT is denied.
- Verify existing migration 026/041/047 definitions and existing-table RLS/grants are unchanged.

No production/customer data, backfill, payment, provider, commission posting, worker, scheduler or real financial operation is included.

## 4. Explicit exclusions

This request does not authorize:
- API/order-confirmation route integration.
- Order GET/list response changes or receipt/commission consumer cutover.
- Tax, shipping, discount or currency policy decisions.
- Production database access, production migration, backfill or data repair.
- Payment/provider connection, financial posting or commission activation.
- Merge, release, deployment or public activation.
- Changes to existing-table RLS/grants.
- Render or any paid infrastructure.

Each excluded item requires its own review and Founder authorization.

## 5. Authorization decision required

Founder approval is requested for this combined, bounded non-production scope only:
1. Write the forward-only migration 048 and related non-production schema/validator code.
2. Configure RLS and least-privilege grants on the five new OFG-02 tables only, without altering existing-table RLS/grants.
3. Apply the migration to a disposable synthetic PostgreSQL database and run the listed database/RLS integration tests.

If approved, record the exact Founder decision and scope before the first migration/RLS code write. If not approved, continue only read-only design and documentation.

**Current status: PENDING FOUNDER APPROVAL — NO MIGRATION OR DATABASE ACTION TAKEN.**
