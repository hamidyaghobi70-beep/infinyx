> **JANUARY 2027 SUPERSESSION NOTICE — SCOPE BOUNDARY.** This draft work package says to leave receipt and commission behavior unchanged. That boundary is no longer sufficient for the current product model: the approved commission is assessed at seller acceptance, and the existing migration-049 validator's buyer-payment-receipt prerequisite is incompatible. Treat this work package as a historical OFG-02 planning artifact; do not implement its downstream consumer boundary without reconciling the January commission contract and current source audit. See draft [PR #429](https://github.com/hamidyaghobi70-beep/infinyx/pull/429).

# RINOVYX OFG-02 — Implementation Work Package and Authorization Gates

- Document ID: `RINOVYX-ORDER-FIN-OFG-02-WORK-PACKAGE-001`
- Revision: `R0.1.0`
- Status: `DRAFT — PLANNING ONLY — NOT APPROVED FOR IMPLEMENTATION`
- Design: `RINOVYX-ORDER-FIN-OFG-02-DESIGN-001`
- Test specification: `RINOVYX-ORDER-FIN-OFG-02-TEST-SPEC-001`

## 1. Scope objective

Implement a deterministic, integer-only, server-authoritative order calculation and persist a complete immutable financial snapshot atomically with confirmation. Keep customer payable separate from commission-eligible net merchandise. Do not change receipt or commission behavior in this work package.

## 2. Ordered work packages

| WP | Work | Deliverable / exit gate |
|---|---|---|
| OFG02-00 | Reconcile exact base/head, migration 047, migration 026 compatibility and all order writers/readers | Exact-head source map and approved migration strategy |
| OFG02-01 | Close financial policy inputs: denomination, discount stacking, rounding, tax treatment, shipping and other-charge allow-list | Founder/legal/accounting decisions recorded; unresolved values block implementation |
| OFG02-02 | Specify canonical money types, checked arithmetic boundaries, input validation and deterministic calculation versioning | Reviewed pure-calculation interface and invariants |
| OFG02-03 | Implement line gross and discount allocation with stable largest-remainder tie-break | Pure engine + deterministic/property tests |
| OFG02-04 | Implement approved tax/shipping/other charge adapters using explicit evidence states | Typed components; unknown/conflicted values fail closed |
| OFG02-05 | Design and implement additive schema evolution: allocations, typed charges, completeness and audit provenance | Forward-only migration, tenant composite FKs, constraints, immutability and authorized RLS/grants |
| OFG02-06 | Wire engine into atomic confirmation transaction | One COMPLETE snapshot or no confirmation; concurrency/idempotency safety |
| OFG02-07 | Update API serialization/read models without changing historical fallback semantics | Compatibility/API evidence |
| OFG02-08 | Execute authorized non-production test suite | Exact-SHA CI/test evidence from synthetic disposable DB only |
| OFG02-09 | Independent technical audit and final report | Pass/revise/reject with findings and evidence links |

## 3. Dependencies and stop conditions

- OFG-01 branch remains unmerged. OFG-02 implementation must start from a deliberately selected and approved exact base; do not assume PR #177 or the OFG-01 branch is the target integration branch.
- Migration 026 currently requires `orders.total_minor_units = orders.subtotal_minor_units`. This must be reconciled before nonzero discount or payable charges can be confirmed. Do not weaken or alter that constraint without a reviewed additive migration plan and explicit authorization.
- Migration 047 currently validates legacy subtotal-only snapshots. OFG-02 needs a new calculation version and a reviewed replacement/evolution of the validator. Do not bypass or weaken the trigger.
- The current snapshot header has no child allocation/charge tables or completeness state. OFG-02 requires schema evolution; no in-place mutation is implied by this plan.
- Tax rules, legal treatment, currency denomination and rounding are not supplied by this work package. No production rate or amount may be invented.
- Existing receipt and commission readers remain untouched. Their cutovers are independent future work packages.
- Any cross-tenant, missing-source, currency mismatch, overflow, unknown tax/charge, or inconsistent total is a stop condition.

## 4. Security and data boundaries

- Derive tenant and actor from authenticated server context.
- Lock draft order and relevant authoritative inputs inside one tenant-authorized transaction.
- New tables require explicit tenant isolation, immutable evidence, least privilege and actual-role RLS verification.
- No changes to existing-table RLS/grants unless separately authorized.
- No production/customer data reads, backfill, data repair, ledger posting, provider, payment collection, refund, worker, scheduler or automatic suspension.
- Test data must be synthetic and database must be demonstrably disposable.
- Do not create a PR or trigger CI until the branch strategy and test scope are authorized.

## 5. Founder authorization matrix

| Activity | Status |
|---|---|
| Architecture and test design | Prepared in this package |
| Source/code implementation | Requires separate explicit authorization |
| New schema/migration changes | Requires explicit authorization and exact scope |
| RLS/grant changes | Requires separate explicit authorization |
| Typecheck/build/tests/CI | Requires separate explicit verification authorization |
| Production data/backfill | Not authorized; separate approval required |
| Receipt/commission behavior or cutover | Not in OFG-02; separate work package and approval |
| Provider/payment/financial operations | Not authorized |
| Merge/release/deploy/publication | Not authorized; separate approval required |

## 6. Completion report requirements

The final report must identify exact base and code SHA, every changed file, migration number, policy versions, calculation examples, test counts/results, PostgreSQL version and disposable database evidence, actual-role RLS/grant inspection, compatibility results, unresolved issues and explicit non-production-only attestation. It must state that technical completion does not establish readiness for customer billing or financial activation.

**Disposition:** DRAFT — PLANNING ONLY — NOT APPROVED FOR IMPLEMENTATION. PR #177 must remain Open/Draft/Not Merged.
