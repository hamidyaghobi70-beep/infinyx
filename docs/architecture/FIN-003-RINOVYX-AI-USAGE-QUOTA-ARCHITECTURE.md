# FIN-003 — AI Usage & Quota Architecture
**ID:** RINOVYX-FIN-003 | **Revision:** R0.1.0 | **Status:** DRAFT — DESIGN ONLY — RELEASE HOLD

## Purpose
Define plan allowances, estimates, reservations, metering, consumption, release and quota enforcement independently from subscription payments and commission.

## Request lifecycle
CREATED → ESTIMATED → RESERVED → EXECUTING → SUCCEEDED / FAILED / UNKNOWN_OUTCOME → RECONCILED.

Release a reservation only when execution is known not to have incurred a billable operation or reconciliation authorizes release. An ambiguous provider timeout remains UNKNOWN_OUTCOME; blind retry is prohibited.

## Credit model
Credits are normalized usage units, not one request each. Debit depends on measurable input/output tokens or provider-equivalent units, model class, operation category and versioned coefficients. Provider/model and coefficients are not yet selected or verified.

Allowance is derived from append-only events: opening allowance plus valid top-ups minus committed usage and active reservations, with explicit expiry/reversal treatment. A cached balance is a projection, never the source of truth.

## Controls
- Estimate then reserve atomically.
- Enforce quotas server-side per store.
- Use idempotency to prevent duplicate debits.
- Reconcile estimates against actual provider usage/cost.
- No paid overage or automatic top-up without explicit consent.
- At exhaustion, pause new billable AI while preserving core data and manual workflows.
- Proposed warnings at 70% and 90% are design defaults only.
- Keep AI ledger separate from subscription and commission ledgers.

## Logical records
Allowances, usage requests, reservations, usage ledger, cost records, reconciliations and metering policy versions. Conceptual only; no migration authorized.

## Acceptance
Concurrent requests cannot overspend; duplicates cannot debit twice; reservations are recoverable; actual cost is reconcilable; unknown outcomes remain quarantined; tenant isolation is verified.

## Open decisions
Provider/model, token pricing, FX, coefficients, final quotas, credit expiry/rollover and overage products remain open.

## Non-authorization
No provider selection/connection, paid test, code/schema change, worker or activation is authorized.

## Repository implementation status (R0.1.1)

The reviewed source tree contains agent runtime/orchestration and model-port code, but no dedicated AI usage ledger, quota reservation repository, metering policy module, cost reconciliation service or authenticated AI-usage API was identified. Agent execution capability must not be treated as proof of credit metering or quota enforcement.

Accordingly, all allowance values, credit accounting, reserve/commit/release lifecycle and exhaustion controls in this document remain target architecture only. No AI credit debit, provider-cost attribution, automatic overage or per-plan AI quota enforcement is currently established by the reviewed evidence. Revalidate at the exact future implementation commit.
