# FIN-008 — Financial Failure & Recovery
**ID:** RINOVYX-FIN-008 | **Revision:** R0.1.0 | **Status:** DRAFT — DESIGN ONLY — RELEASE HOLD

## Purpose
Define safe behavior during partial failure, duplicate delivery, concurrency, provider ambiguity and recovery.

## Failure classes
1. Known pre-execution failure: no external side effect; reservation may be released.
2. Known completed success: trusted evidence; commit and reconcile.
3. Known failure with provider charge: record actual charge and reconcile.
4. Unknown external outcome: retain UNKNOWN_OUTCOME; do not blindly retry.
5. Internal persistence failure: do not acknowledge success; retry only through durable idempotent operation.
6. Event delivery failure: transactional outbox retries stable event ID; consumers deduplicate via inbox.

## Concurrency
Use atomic reservation, expected-version compare-and-swap or row-level serialization per aggregate, unique idempotency constraints and transaction boundaries. Cache/application pre-check alone is insufficient.

## Recovery protocol
Identify aggregate and last durable version; load immutable history and external evidence; determine whether side effect occurred; reconcile provider state; apply one idempotent completion or compensating event; preserve evidence and operator identity; escalate unresolved discrepancies.

## Saga boundaries
Do not use distributed database transactions across providers and internal domains. Use explicit state machines, outbox/inbox, idempotent handlers and reconciliation. Compensation is a new business event, not deletion.

## Acceptance
Crash/restart cannot duplicate money or credits; event delivery is at-least-once with idempotent effects; unknown outcomes remain quarantined; replay is safe; recovery is auditable.

## Open decisions
Retry schedules, reservation timeout, alert thresholds, RTO/RPO, escalation ownership and runbooks require reliability review.

## Non-authorization
No worker/scheduler activation, provider retry, live payment, production recovery or deployment is authorized.

## Repository implementation status (R0.1.1)

The commission suspension flow includes a durable outbox and successive migrations for due-time validation, claim guards, lease tokens and claim recovery. The seller receipt route explicitly inserts a dormant work item and does not start a worker. No active commission suspension worker/scheduler was identified in the reviewed `src` and `scripts` inventories.

Subscription payment source includes idempotent provider-event identity and reconciliation contracts, but its PostgreSQL adapter is explicitly dormant and no provider integration is wired. Therefore these patterns are partial foundations, not end-to-end recovery guarantees. Unknown external outcomes, retry behavior and automated recovery must remain unclaimed until operational workers/adapters and fault-injection evidence are available.
