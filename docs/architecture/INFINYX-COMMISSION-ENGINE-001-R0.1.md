# INFINYX — Commission Engine Architecture R0.1

- Document ID: INFINYX-COMMISSION-ENGINE-001
- Version: R0.1
- Date: 2026-12-01
- Status: DRAFT — CONCEPTUAL ARCHITECTURE
- Provenance: Consolidated from recorded Founder decisions and prior design summaries; not represented as verbatim recovered source.
- Implementation status: Not asserted. No implementation or test execution is evidenced by this document.

## Purpose
Calculate and manage referral commissions from approved sales using versioned commercial rules.

## Processing flow
Approved sale evidence → referral attribution → applicable versioned commission policy → deterministic calculation → commission obligation → shared Ledger → settlement and reconciliation.

## Commercial baseline
The recorded design decisions include 12-month referral attribution, configurable progressive commission, commission only on approved sales, a 24-hour settlement target, a global cap of five unsettled product units, invitation credit funded only from INFINYX's commission share, and configurable reduction of the referring-store incentive. These are design decisions, not deployed behavior.

## Separate cycles
1. Global sales admission cap: five unsettled units across the network.
2. Customer purchase cycle: 24-hour period begins at unit five; an incomplete cycle below five is reviewed for eligibility 72 hours after the last purchase. Eligibility review is not automatic payment. Valid cancellation/return before the 24-hour completion may revert a completed cycle to incomplete.
3. Commission settlement target: separate 24-hour target, not the customer cycle.

## Determinism
Policy versions, effective timestamps, rounding rules, attribution evidence, and calculation inputs must be retained. Historical calculations must not silently change when policies are updated. Use integer minor units.

## Exceptions
Returns after settlement create linked compensating entries. UNKNOWN_OUTCOME is not treated as failure. Reconciliation cases remain open until evidence-based resolution. No implicit cross-store netting.

## AI boundary
AI may identify anomalies and produce alerts; it cannot approve, calculate overrides, pay, forgive debt, or impose autonomous restrictions.

## Acceptance tests
Attribution boundary; policy effective date; progressive tier boundaries; deterministic rounding; approved-sale gate; returns before/after settlement; invitation-credit source; global-cap interaction; replay/idempotency.

## Open decisions
Exact progressive-tier semantics, attribution conflict rules, customer identity model, tax/accounting treatment, and detailed exception policy require Founder and professional review.

## Governance boundary
This document is documentation-only. It does not authorize code, schema, database, runtime, provider, Agent, production financial changes, merge, release, or deployment. Founder approval and independent review remain required.
