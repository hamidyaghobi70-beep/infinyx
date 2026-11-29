# Stage 4 D7 Runtime Limit Source Map

**Status:** Design evidence only; not an owner-approved D7 policy or implementation authorization.  
**Parent:** PR #103, Transaction Unit of Work Contract.  
**Scope:** Map existing source-level bounds and gaps to the unresolved D7 decisions so that future numeric policy is not invented or duplicated.

## 1. Executive summary

The inspected Core/API snapshot already contains several local bounds:

- HTTP JSON request parser: 100 KiB.
- HTTP rate limiter: 100 requests per 15 minutes.
- Guarded memory serialized value: 64 KiB.
- Guarded memory policy-evaluation timeout: 5,000 ms.
- Guarded memory audit-publication timeout: 5,000 ms.
- Protected-operation execution tracks active handlers and requests cooperative cancellation during shutdown, then drains them.

These are existing implementation constants/configurations, **not a complete D7 policy**. They have different scopes and enforcement points, and none establishes a global/per-class admission quota, a bounded queue, a durable D6 execution lease, or a hard cancellation guarantee.

No new numeric threshold is selected here. The owner must approve any changed or additional values before implementation.

## 2. Exact source snapshot

The source map in PR #100 inspected commit `08e17e47d038a28a9d4140c7461490acf79f904c`. Relevant exact file blob SHAs:

| File | Blob SHA | D7-relevant evidence |
|---|---|---|
| `src/api/app.ts` | `dfa041a41f1da4043582d5b269ce5725bcfc8253` | JSON parser 100 KiB; rate limit 100 per 15 minutes |
| `src/core/guarded-memory-port.ts` | `bf7cd4d9cca26d13569fcfb8dadc2ca9b2a045f6` | 64 KiB default serialized value; 5 s policy and audit timeouts |
| `src/core/protected-operation-executor.ts` | `903d8828dec3fc4d417b1aa8ef99aa0d5c8fcd6c` | Active handler tracking, cooperative abort on shutdown, drain until settlement; no configured active-handler cap visible in this file |
| `src/core/contracts.ts` | `a7cfa459f175eb8f101c334c3ec56a5d660e12d9` | Caller-supplied actor identity is explicitly not authenticated by Core; per-invocation operation ID; policy deadline uses monotonic time |

This is a bounded source review of these exact files, not a repository-wide proof that no other limits or controls exist.

## 3. Existing bounds versus D7 dimensions

| Dimension | Existing evidence | What it does not prove |
|---|---|---|
| HTTP request bytes | Express JSON parser configured to 100 KiB | Does not bound decoded object complexity, nested values, non-HTTP entry points, or total in-flight memory |
| Memory value bytes | GuardedMemoryPort default 64 KiB after JSON serialization | Does not define request-body policy, total stored data quota, aggregate batch size, or envelope overhead policy |
| Request rate | Express rate limiter configured to 100 requests / 15 minutes | Does not define per-operation-class budgets, authenticated-principal accounting, cross-process consistency, or restart semantics |
| Policy evaluation time | Default 5,000 ms timeout | Timeout response is not proof the underlying evaluator stopped; the wrapper consumes late completion |
| Audit publication time | Default 5,000 ms timeout; allow is refused if audit publication does not complete successfully within the bound | Timeout is not proof subscriber work stopped; it is not the durable PostgreSQL commit acknowledgement contract |
| Active protected handlers | Executor records active handlers and drains them during shutdown | No explicit maximum active count, per-class cap, or bounded waiting queue is configured in the inspected executor |
| Cancellation | AbortSignal is propagated; shutdown requests cooperative cancellation | AbortSignal is cooperative and does not prove arbitrary handler/backend work has settled |
| Database UoW | PR #103 requires bounded transaction/pool/query work but selects no values | Pool size, acquisition timeout, statement/lock timeout, transaction ceiling and retry budget remain unset |

## 4. Important semantic distinctions

1. **Request rate is not concurrency.** A 100-per-15-minute HTTP limit does not cap simultaneous long-running handlers.
2. **Payload bytes are not decoded complexity.** A byte ceiling does not by itself bound nesting, collection count, CPU cost, or aggregate allocations.
3. **Caller timeout is not cancellation.** A timeout may stop waiting while underlying work continues. Capacity must remain reserved until actual settlement.
4. **Abort request is not forced termination.** Existing shutdown behavior is cooperative and drains active handlers; D7 must not claim a hard execution cutoff from an AbortSignal alone.
5. **Policy/audit timeout is not an end-to-end operation deadline.** These are separate stage-specific bounds. D6 needs one immutable, server-derived deadline and bounded execution budget enforced at every relevant effect boundary.
6. **Process-local controls are not durable global quotas.** The current inspected files do not establish a durable cross-process quota ledger or a restart-persistent concurrency reservation system.
7. **Existing constants are not automatically owner-approved D7 limits.** Any reuse, override, or extension needs explicit policy alignment and tests.

## 5. D7 decision crosswalk

Before implementation, the owner decision record should resolve:

| Decision area | Required decision | Current status |
|---|---|---|
| Operation classes | Exact protected operation classes and which budgets apply | Open |
| Request/value limits | Whether existing 100 KiB and 64 KiB values remain, change, or are supplemented by decoded-complexity limits | Existing source values; D7 approval open |
| Rate limits | Scope, algorithm, burst, rejected-attempt accounting, restart behavior | Existing HTTP limiter only; D7 policy open |
| Concurrency | Global and per-class active-operation caps; per-key serialization where needed | Open |
| Queueing | Immediate rejection or bounded wait; if queued, maximum queue length, wait and fairness | Open |
| End-to-end deadline | Start point, queue inclusion, propagation, monotonic enforcement and late settlement | Open |
| D6 execution budget | Unit, maximum, decrement semantics and effect-boundary checks | Open |
| Cancellation | Which handlers support cooperative cancellation; settlement and late-result reconciliation | Open |
| Database resources | Pool maximum/reserved capacity, acquisition timeout, statement/lock timeout, transaction ceiling | Open |
| Retry policy | Retryable conditions, maximum attempts and total retry-time budget | Open |
| Audit behavior | Fail-closed/fail-open per operation class and bounded diagnostics | Open |
| Restart semantics | Treatment of active reservations, rate counters and unresolved operations after process restart | Open |

## 6. Conservative design recommendations (not decisions)

For the current local, synthetic-test-data Stage 4 scope, the following are recommendations to bring to the owner, not approved policy:

- Prefer immediate rejection at capacity over introducing a queue. If a queue is later justified, require explicit finite length, wait deadline and fairness semantics.
- Keep HTTP request size, decoded-value complexity, individual memory value size, active concurrency, rate, database concurrency and audit output as separate controls.
- Keep all limits typed, validated at startup, with hard upper bounds; missing or contradictory safety configuration should fail closed for protected operations.
- Reserve capacity before effects and release it only after the underlying operation actually settles.
- Derive one end-to-end deadline from a trusted monotonic clock at ingress; propagate remaining time and enforce it at every effect boundary. Persist the corresponding wall-clock deadline only where durable D6 admission needs it, with a documented clock-skew policy.
- Never interpret timeout, lost acknowledgement, or caller disconnect as proof of cancellation, rollback, or non-execution.
- Do not use caller-supplied actor IDs as quota identities. Trusted identity and tenant authority must come from the approved ingress/registry path.
- Keep PostgreSQL admission transactions short and free of module callbacks, network waits, or queue waits.

## 7. Required verification before D7 approval

- Verify all entry points that can reach protected operations and memory writes.
- Confirm whether the HTTP rate limiter uses a process-local or shared store in the actual runtime composition; do not infer cross-process semantics from the route configuration alone.
- Add deterministic tests for byte limits, decoded complexity, concurrent admission, saturation, queue rejection (if any), late settlement, shutdown drain, timeout behavior, and restart semantics.
- Prove that all capacity reservations are released on every terminal path and retained on unresolved work.
- Prove D6 deadline/budget enforcement at every effect boundary; a configuration value or persisted admission row alone is insufficient.
- Align database pool and transaction bounds with application concurrency and recovery/admin reserved capacity.
- Verify that logs, errors and metrics never include raw idempotency tokens, sensitive payloads or credentials.

## 8. Scope and gates

- Documentation only; no runtime code, SQL, migration, dependency, workflow, configuration, or credential changes.
- No numeric D7 values selected or approved.
- No claim of D6 conformance, production readiness, or complete resource isolation.
- This source map does not replace the independent security/architecture audit checkpoint recorded in PR #103.
- **No DDL, migration, or runtime implementation may begin before the required independent audit is completed, its findings are recorded, and the owner separately authorizes the next step.**
- No merge, release, or deployment authorization.


## 9. Additional lifecycle and shutdown source evidence

The same bounded source snapshot includes these exact files:

| File | Blob SHA | Evidence |
|---|---|---|
| `src/server.ts` | `cdc11d6554e28a43702c5cca7d9cc663851cfe6a` | Runtime composition sets `drainTimeoutMs: 10_000` |
| `src/core/server-runtime.ts` | `ec6b233c1346e03491a158b888a2161681e87ca9` | HTTP drain timeout closes remaining HTTP connections; then calls `core.stop()` and awaits it |
| `src/core/core-engine.ts` | `d8120cc84f7ab2c882371ad031bc2543f8fc23c2` | Shared policy-shutdown/protected-handler-drain deadline defaults to 30,000 ms; module cleanup starts only after both settle |
| `src/core/config.ts` | `f7b673442ff6c22b22f710f855bac93f009c4b43` | HOST defaults to `127.0.0.1`, but environment configuration can override it |
| `package-lock.json` | `c80a6783dc89b94291219e8b628d90abed57b75c` | Resolves `express-rate-limit` to 8.7.2; app config does not explicitly supply a store |

Additional distinctions:

- The 10-second value is an HTTP server drain timeout, not an end-to-end protected-operation deadline and not a maximum for `core.stop()`.
- After HTTP drain, shutdown awaits `core.stop()` without an additional timeout at the server-runtime wrapper. However, the inspected CoreEngine has its own shared policy-shutdown/protected-handler-drain deadline, defaulting to 30 seconds; module cleanup begins only after both settle.
- If policy shutdown or protected-handler drain misses that shared deadline, Core transitions to `unresolved`, rejects `stop()`, and deliberately does not start module cleanup. The 30-second default is source evidence, not an owner-approved D7 end-to-end operation deadline.
- The executor requests cooperative abort and drains active handlers. The Core deadline bounds how long it waits before declaring unresolved; it does not forcibly terminate an uncooperative handler or prove its side effects stopped.
- The rate-limit configuration does not explicitly identify a shared/distributed store. The inspected source alone does not establish cross-process quota consistency or restart behavior. Those semantics must be verified before D7 claims them.
- `HOST` defaults to loopback in config, but the environment can override it. The source default is not proof of the actual runtime binding; local deployment configuration must be separately validated.

These are lifecycle/source facts, not recommendations to weaken graceful shutdown. D7 must distinguish an HTTP connection-drain bound, a Core handler-settlement policy, and a protected operation's own immutable deadline.

## 10. Scope and gates (clarification)

- Documentation only; no runtime code, SQL, migration, dependency, workflow, configuration, or credential changes.
- No new numeric D7 values selected or approved. Existing 10-second HTTP drain and 30-second Core shared shutdown defaults are recorded as source evidence only.
- No claim of D6 conformance, production readiness, hard cancellation, or complete resource isolation.
- This source map does not replace the independent security/architecture audit checkpoint recorded in PR #103.
- **No DDL, migration, or runtime implementation may begin before the required independent audit is completed, its findings are recorded, and the owner separately authorizes the next step.**
- No merge, release, or deployment authorization.
