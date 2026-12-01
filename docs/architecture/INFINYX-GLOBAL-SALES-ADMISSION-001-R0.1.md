# INFINYX — Global Sales Admission Control R0.1

- Document ID: INFINYX-GLOBAL-ADMISSION-001
- Version: R0.1
- Date: 2026-12-01
- Status: DRAFT — CONCEPTUAL ARCHITECTURE
- Provenance: Consolidated from recorded Founder decisions and prior design summaries; not represented as verbatim recovered source.
- Implementation status: Not asserted. No implementation or test execution is evidenced by this document.

## Purpose
Enforce the founder-defined network-wide limit on unsettled product units.

## Founder-defined rule
Each product unit sold counts as one unit. The cap is global across all stores/merchants; a shared product identifier does not partition or reset it. At five unsettled units, new sales are blocked network-wide. Existing obligations continue to be reconciled and settled. If the counter cannot be trusted, admission fails closed.

## Atomicity
Admission must use a database-backed atomic reservation/capacity mechanism (for example, a locked global state row or equivalent serializable/constraint-backed design), not an in-memory counter. Concurrent requests must not oversubscribe capacity.

## Lifecycle
Admission request → stable unit/operation identity → atomic capacity decision → valid sale record → obligation tracking → release only after verified settlement or a separately approved qualifying event. A reservation is not itself a sale or settlement.

## Exceptional handling
UNKNOWN_OUTCOME does not release capacity. Definite pre-sale failure may release a reservation under audited rules. Cancellation/return effects follow the approved commercial policy. Counter projections are rebuildable; authoritative records remain source of truth.

## Unresolved decision
Whether active reservations count toward the five-unit cap has not been approved by the Founder. Keep this configurable/unresolved; do not silently decide it.

## Acceptance tests
Six concurrent attempts at empty capacity; multi-store races; shared product IDs; duplicate requests; payload mismatch; timeout; DB failure; concurrent admission/settlement; cancellation/return; corrupted counter and rebuild.

## Governance boundary
This document is documentation-only. It does not authorize code, schema, database, runtime, provider, Agent, production financial changes, merge, release, or deployment. Founder approval and independent review remain required.
