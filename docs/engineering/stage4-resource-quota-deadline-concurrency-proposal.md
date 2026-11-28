# Stage 4 Resource, Quota, Deadline, and Concurrency Policy — Design Proposal

**Document ID:** INFINYX-STAGE4-D7-DESIGN-001  
**Status:** Proposed; not approved for implementation  
**Scope:** Design-only documentation for the local, synthetic-test-data Stage 4 direction.  
**Runtime impact:** None. This document does not add runtime code, migrations, dependencies, credentials, keys, or active enforcement.

## 1. Purpose and boundaries

Define the policy questions and safety properties needed to keep Stage 4 memory/audit operations bounded under load, duplicate requests, slow operations, and concurrent access.

This proposal is limited to the approved local test environment. It does not authorize public/LAN listeners, production workloads, real user data, multi-tenant deployment, or agent/tool execution. It does not change PR #84, MemoryPort, GuardedMemoryPort, or any runtime contract.

The proposal separates four controls that must not be treated as interchangeable:

- **Quota:** total resource budget over a defined scope/window.
- **Rate limit:** how quickly new work may be admitted.
- **Deadline:** the latest time at which work may continue to be useful.
- **Concurrency limit:** how much work may be active at once.

## 2. Resource budget model

Before implementation, define explicit bounded budgets for:

- request and payload bytes;
- decoded value size and nesting/collection complexity;
- active operations globally and per operation class;
- queued/waiting operations and queue wait duration;
- child activities and nested activity depth, where applicable;
- database connections and outstanding queries;
- retries and total retry time;
- audit events and diagnostic output;
- migration work and records processed per batch.

Every budget needs a scope, unit, enforcement point, reset/replenishment rule, and observable rejection behavior. Limits must be enforced before expensive allocation or side effects wherever practical.

Do not assume that a limit in one layer automatically bounds another layer. For example, a request-count quota does not bound payload bytes, database work, or child activity fan-out.

## 3. Admission control and overload behavior

Proposed control flow:

1. Validate the request shape and declared size before decoding or allocating large structures.
2. Check whether the operation class is enabled in the current local test configuration.
3. Reserve all required quota/concurrency capacity atomically before starting side effects.
4. Reject immediately when capacity is unavailable, or wait only if a bounded queue policy is explicitly approved.
5. Release reservations only when the underlying work has actually settled, not merely when the caller stops waiting.
6. Record a bounded, non-sensitive outcome for accepted and rejected work.

Overload must fail predictably. Do not silently drop accepted work, create an unbounded queue, or report success before the operation's required durable work has completed.

Whether the system should reject immediately or use a short bounded wait is an owner decision. Queue length and wait duration must never be unbounded.

## 4. Rate limits and quota accounting

Rate limits should be specified independently for each operation class that has materially different cost. A read, write, audit append, and migration batch may need different budgets.

The policy must define:

- accounting key/scope (local process, owner, operation class, or another approved scope);
- fixed-window, sliding-window, token-bucket, or other algorithm;
- burst allowance and replenishment behavior;
- whether rejected attempts consume quota;
- behavior across process restart;
- behavior when the quota store is unavailable or inconsistent;
- whether limits are shared across processes or process-local only.

For the current local single-tenant test scope, do not invent tenant identifiers or imply multi-tenant isolation. Any future broader scope requires a separate trust-boundary and authorization design.

Quota accounting must not rely solely on caller-supplied identity. Until a trusted identity boundary exists, policy scope must be explicit and conservative.

## 5. Deadlines, cancellation, and settlement

A deadline is an end-to-end budget, not merely a timeout on the caller's wait.

The contract should define:

- when the deadline starts;
- whether queue wait consumes the same deadline;
- how remaining time is propagated to database and child operations;
- what happens when the deadline expires before admission or during execution;
- which operations support cooperative cancellation;
- how late completion is observed and reconciled.

A caller timing out does not prove that the underlying operation stopped. Capacity reservations and child-activity tracking must remain held until actual settlement. A late result must not be mistaken for a successful result within the caller's deadline.

Cancellation is cooperative unless a separately designed and tested execution boundary guarantees otherwise. Do not describe a JavaScript promise timeout or abort signal as hard process termination.

## 6. Same-key concurrency and idempotency

For operations that update or create state associated with the same logical key, define the conflict policy before implementation.

Possible policies include serialized execution per key, optimistic version checks, or database-enforced uniqueness/locking. The selected policy must specify:

- the exact key derivation and trust source;
- whether two requests with the same key are duplicates or competing updates;
- ordering guarantees;
- behavior for a duplicate arriving while the first request is pending;
- behavior after lost acknowledgement and retry;
- behavior after process restart;
- lock/reservation lifetime and cleanup after failure.

Do not use raw sensitive values as lock keys or expose them in logs. Prefer a stable, appropriately scoped identifier. Hashing a caller-controlled key does not make its provenance trustworthy.

Idempotency identifiers must be scoped and retained according to an approved policy. Reusing an identifier with different immutable request content must be rejected rather than silently treated as a retry.

## 7. Database and audit interaction

Database pool size, query concurrency, transaction duration, and migration batch size must be bounded consistently with application-level admission controls.

The design must avoid holding scarce database connections while waiting on unrelated work. Transactions should remain as short as correctness allows. Lock ordering and retry behavior must be documented to reduce deadlock risk.

Audit recording must not be bypassed when an operation is rejected or fails at a policy boundary, where the audit contract requires a record. However, an audit-system failure must have an explicit fail-closed or fail-open decision for each operation class; no universal behavior is assumed here.

The current PostgreSQL adapter's known limitations remain unchanged. This proposal does not prove process-restart recovery, trusted actor provenance, snapshot-consistent cursor scans, or production database configuration.

## 8. Fairness and starvation

If bounded waiting is approved, define whether admission is FIFO, weighted, priority-based, or another explicit policy. Priority must not permit unbounded starvation of lower-priority work.

For the current test-only scope, keep the policy simple and observable. Do not add priority classes or scheduling complexity unless a demonstrated requirement justifies them.

## 9. Configuration and safe defaults

Any future limits must be:

- explicitly named and typed;
- validated at startup;
- bounded by hard maximums;
- documented with units and scope;
- observable without logging sensitive request content;
- deterministic in tests;
- changeable only through an approved configuration path.

Missing, malformed, or contradictory safety-limit configuration must not silently disable enforcement. The exact fail-safe behavior is an owner decision and must be consistent with the operation's risk.

No numeric quota, rate, deadline, concurrency count, queue size, or payload limit is selected by this proposal.

## 10. Required tests before implementation

Use synthetic fixtures and deterministic clocks where possible. Test:

- rejection before expensive allocation when size limits are exceeded;
- atomic reservation under simultaneous admission attempts;
- global and per-class budget enforcement;
- bounded queue behavior, if queues are approved;
- rate replenishment, burst handling, and restart semantics;
- deadline propagation through queue, database, and child work;
- caller timeout while underlying work remains pending;
- capacity release only after actual settlement;
- cooperative cancellation and late-result reconciliation;
- same-key serialization/conflict behavior;
- duplicate retry with identical content and rejection with changed content;
- process restart during pending work and idempotent recovery behavior;
- database pool saturation and bounded retry behavior;
- audit failure at admission, execution, and settlement boundaries;
- no sensitive values in errors, logs, or metrics;
- fairness/starvation properties for any approved queue policy.

Tests must distinguish caller completion from underlying work settlement. A test that only asserts a timeout response is insufficient evidence that resources were released safely.

## 11. Decisions still required

The owner must decide or explicitly delegate:

1. operation classes covered by D7;
2. resource dimensions and accounting scopes;
3. concrete quotas, rates, burst allowances, and replenishment windows;
4. deadline values and whether queue time is included;
5. immediate rejection versus bounded waiting;
6. global, per-class, per-key, and per-process concurrency limits;
7. same-key conflict and ordering semantics;
8. trusted source and derivation of idempotency/locking keys;
9. retry policy, maximum attempts, and total retry budget;
10. process-restart behavior for quota and idempotency state;
11. fairness policy, if any queue is approved;
12. audit failure behavior for each operation class;
13. metrics/diagnostic allowlist and retention;
14. relationship to D6 payload limits and D3 retention/deletion.

No numerical values or enforcement semantics are finalized here.

## 12. Explicit non-goals and approval gates

This proposal does not:

- implement rate limiting, quotas, deadlines, locks, queues, or concurrency controls;
- change PostgreSQL migrations, adapter code, MemoryPort, or GuardedMemoryPort;
- authorize production use, network exposure, multi-tenant operation, or agent/tool execution;
- resolve the existing adapter recovery and cursor snapshot limitations;
- declare Stage 4 complete or production-ready.

Implementation requires a separate, narrowly scoped owner approval after the relevant decisions are recorded. PR #84 remains Draft and unmerged. No merge, release, or deployment is authorized by this document.
