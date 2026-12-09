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

## Deep repository verification — AI usage (R0.1.2)

The current evidence review reconfirms that agent/model execution abstractions exist, but the reviewed source tree does not establish a dedicated usage ledger, atomic quota reservation store, metering policy/version registry, authenticated usage API, or durable reconciliation worker. No executable path was evidenced that reserves plan allowance before model execution, commits measured usage exactly once, or releases unused reservation after a verified non-billable failure.

Consequences:
- Plan-level AI allowances and credit quotas are not enforced by this repository evidence.
- Concurrent overspend prevention, duplicate debit protection, tenant-attributed usage history and reservation recovery are not proven.
- Agent runtime success/failure states must not be used as financial usage evidence without a separate metering boundary.
- UNKNOWN_OUTCOME must remain a first-class state where provider billing cannot be determined; retrying blindly could double-charge or double-debit.
- AI feature availability must not imply included quota or paid overage until entitlement-to-metering enforcement is connected and tested.

Required implementation evidence before acceptance: atomic tenant-scoped reservation with a unique idempotency key; immutable policy and price snapshots; provider usage capture; durable commit/release state transitions; replay-safe reconciliation; concurrent quota tests; and cross-tenant negative tests. This is a documentation audit only; no code, schema, provider or worker was changed.


## AI usage contract reconciliation (R0.2.0)

The detailed target contract is `docs/architecture/RINOVYX-AI-USAGE-COST-CONTRACT-001.md` (R0.1.0). It defines separate customer AI usage and provider-cost records; finite plan allowances; model-aware versioned credits; reserve-before-handoff; exactly-once settlement; UNKNOWN_OUTCOME retention; hard stop at exhaustion; no carryover/automatic overage/top-up; tenant isolation; and exact acceptance tests.

DEC-FIN-07 is Founder-approved at policy level. Numeric allowances, per-request limits and concurrency ceilings remain unset pending authorized provider/model benchmark evidence. Repository evidence still does not establish an operational usage ledger, reservation store, metering service, authenticated usage API or durable reconciliation worker.

**Disposition:** DRAFT — DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION. No provider, paid test, code, schema, quota enforcement or activation is authorized.
