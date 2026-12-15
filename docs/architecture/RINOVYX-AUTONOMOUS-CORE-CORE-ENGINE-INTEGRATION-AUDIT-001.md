# RINOVYX AUTONOMOUS CORE — Core Engine Integration Audit

**Status:** Architecture audit / implementation baseline  
**Audited repository:** `hamidyaghobi70-beep/infinyx`  
**Audited source revision:** `294571726b18512b3313d238b0ac7c7ff8845206`  
**Scope:** Read-only inspection of the existing Core Engine, agent runtime, persistence adapters, application composition root, and related contracts/tests.  
**This document is not a release approval.**

## 1. Architectural decision

RAC is an autonomy layer integrated into the existing `CoreEngine` module lifecycle. It is not a second engine, parallel service, replacement runtime, or new application composition root.

Existing Core Engine contracts and implementations remain authoritative. New capabilities must be introduced behind existing ports and lifecycle hooks, with the smallest possible changes. A subsystem is not to be rewritten unless a reproducible defect and regression test justify the change.

## 2. Existing architecture map

### 2.1 Core lifecycle and composition

- `src/core/core-engine.ts` owns the lifecycle state machine, module registry, shutdown controller, policy boundary, protected-operation executor, and module-scoped guarded-memory capability construction.
- `src/core/module-registry.ts` provides module registration, dependency ordering, and lifecycle management.
- `src/core/contracts.ts` defines the module, event, memory, policy, protected-operation, and lifecycle contracts.
- `src/core/server-runtime.ts` coordinates startup, HTTP drain, Core shutdown, and process termination.
- `src/server.ts` is the current composition root. It creates `createPrivateAlphaCore(config.AUDIT_DB_PATH)`, optionally composes the authenticated RINOVYX API and PostgreSQL pool, then starts the existing server runtime.
- `src/core/private-alpha-core.ts` attaches the host-owned SQLite audit writer to Core and closes it through a Core module lifecycle hook.

**Finding:** Core Engine is already embedded in the current Node.js application. RAC should be registered as a Core module and use the existing lifecycle; no second server or engine is warranted.

### 2.2 Event delivery

- `src/core/event-bus.ts` implements `InMemoryEventBus`.
- Subscriptions are process-local. Publication snapshots the current subscribers, dispatches handlers concurrently, waits for completion, and reports failures as an `AggregateError`.
- Subscription disposal removes handlers and empty event buckets.

**Gap:** This event bus is not durable. It has no persisted event log, replay after restart, cross-process delivery, retry schedule, or dead-letter handling. It remains suitable for in-process notifications, not as the durable task queue.

### 2.3 Authorization and protected execution

- `DefaultDenyPolicyEngine` denies by default; `FailClosedPolicyEngine` validates policy requests and decisions and converts evaluator failure/timeout to denial.
- `ProcessIsolatedPolicyEngine` provides a bounded child-process execution boundary for policy evaluation; it is a policy evaluator, not a general agent/tool sandbox.
- `ProtectedOperationExecutor` is the Core-owned authorization/execution boundary. It validates operation inputs, evaluates policy, tracks active work and child activity, supports cancellation/drain, and uses the optional audit persistence port.
- `GuardedMemoryPort` binds memory access to a host-issued tenant/actor/module scope and enforces policy and audit before backend access.
- `src/core/authenticated-principal.ts` provides trusted principal construction from verified identity/session objects.

**Gap:** The RAC task runner must not bypass these boundaries or treat a model response as authorization. Every side effect must be represented by an allowlisted operation with deterministic input validation and policy enforcement. The existing policy timeout contract has a documented limitation where the non-cooperative evaluator may continue after the caller receives a deny; execution-sensitive integrations must prefer cancellable/isolated execution and must not assume a timeout alone kills work.

### 2.4 Memory and audit persistence

- `MemoryPort` and `VersionedMemoryPort` are defined in `src/core/contracts.ts`.
- `GuardedMemoryPort` provides scoped access checks, fail-closed policy/audit behavior, size validation, and version-aware operations when supported by the backing store.
- `SQLiteVersionedMemoryStore` implements atomic versioned read/write/delete using SQLite transactions.
- The SQLite memory adapter is explicitly single-process, uses exclusive locking, and stores plaintext JSON. It does not provide encryption, key management, backup, retention, or multi-process access.
- `AuditPersistencePort` is append-only. `SQLiteAuditPersistence` persists a constrained event envelope and reconciles ambiguous commits by event ID.
- The current audit event allowlist is limited to protected-operation intent/outcome/cancellation. The payload allowlist is deliberately empty.

**Finding:** Persistence building blocks exist, but task lifecycle persistence is not provided by the current agent runtime. The inspected `src/server.ts` composition root wires the SQLite audit writer; it does not wire a durable agent task repository or the SQLite memory adapter into the live Core composition.

**Gap:** RAC needs a dedicated, versioned task-state persistence contract and migrations/adapter. It must not overload the current audit table or expand audit payloads to contain prompts, secrets, customer content, or arbitrary model output.

### 2.5 Agent runtime and model boundary

- `src/agent/agent-module.ts` is a `CoreModule` and starts/stops `AgentRuntime` with Core lifecycle signals.
- `src/agent/agent-runtime.ts` validates requests, applies prompt/output/time limits, caps active tasks, tracks cancellation and unresolved provider execution, and retains a bounded in-memory task map.
- `src/agent/agent-orchestrator.ts` currently plans a request and calls a `ModelPort`.
- `src/agent/task-planner.ts` explicitly constrains the model to text-only responses with no tools, network, filesystem, persistent memory, or action authority.
- `src/agent/model-port.ts` supplies `DisabledModelPort` as the safe default. No live model provider is configured by default.
- `src/agent/rinovyx-agent-catalog.ts` currently defines one RINOVYX agent identity, `marketing`, with a bounded set of read/draft capabilities and explicit denied operations.
- `src/agent/rinovyx-agent-operation-gateway.ts` is a separate allowlist/approval gateway for that catalogue. Its executor is injected; the gateway itself does not prove that the operations are registered through Core's protected-operation executor.
- `src/core/rinovyx-local-agent-orchestrator.ts` dispatches only the Smart Marketing Agent and is intentionally limited to the RINOVYX V1 product scope.

**Gaps:**
1. Agent task records and active task state are process-memory only; they are lost on restart.
2. There is no durable queue, scheduler, lease/claim protocol, attempt counter, retry policy, dead-letter state, or startup recovery.
3. The current task planner is a text prompt builder, not a structured multi-step planner.
4. The default model is disabled; no local reasoning model is installed or wired by this audit.
5. The general Agent Runtime is not shown as registered in the current `src/server.ts` composition root.
6. The marketing operation gateway and Core protected-operation execution/audit boundary need an explicit, tested integration contract before any tool execution is enabled.

## 3. RAC integration target

The intended call path is:

```text
Existing HTTP/API and trusted internal events
                  |
                  v
         Existing CoreEngine
     lifecycle / policy / shutdown
                  |
                  v
       RAC CoreModule (new layer)
   intake -> planner -> task repository
                  |
                  v
        durable task dispatcher
       claim / lease / retry / resume
                  |
                  v
      agent capability registry
     model adapter + deterministic
        specialist coordinators
                  |
                  v
       allowlisted tool gateway
                  |
                  v
   Core protected-operation executor
    policy -> validated handler -> audit
                  |
                  v
      existing domain/API services
```

The existing Core EventBus remains the in-process notification mechanism. Durable task state is stored separately behind a new task-store port. The RAC module receives only capabilities supplied by the Core composition root; it cannot construct its own tenant identity, broaden its policy, or access raw database handles.

## 4. Gap register and implementation order

| ID | Gap | Required implementation | Gate |
|---|---|---|---|
| RAC-01 | Agent module not proven to be part of live Core composition | Integrate RAC as a CoreModule using the existing composition root and lifecycle | Lifecycle, shutdown, startup-failure tests |
| RAC-02 | No durable task contract/state machine | Define task/task-attempt records, transitions, idempotency key, version/CAS semantics, and repository port | Contract tests and migration review |
| RAC-03 | No durable queue/claim protocol | Implement atomic claim with bounded leases and concurrency limits using existing persistence infrastructure | Competing-worker and crash-recovery tests |
| RAC-04 | No retry/recovery/dead-letter behavior | Classify retryable failures, bounded exponential backoff with jitter, max attempts, lease expiry recovery, terminal/dead-letter state | Deterministic fake-clock and restart tests |
| RAC-05 | No structured multi-step planning | Add schema-validated plan representation; model output remains untrusted proposal data | Malformed output, prompt-injection, size and budget tests |
| RAC-06 | Tool gateway not proven to use Core protected operations | Route all side effects through Core policy/protected-operation/audit boundary | Denial, tenant isolation, replay, cancellation tests |
| RAC-07 | No durable task-level audit trail | Add a separate redacted task event stream with correlation IDs and append-only semantics | Redaction, ordering, integrity and retention tests |
| RAC-08 | No RAC health/readiness view | Add bounded operational health and queue/worker diagnostics through existing diagnostics patterns | Authorization, stale-state and failure tests |
| RAC-09 | No local reasoning runtime wired | Preserve disabled default; evaluate an optional local model adapter only after hardware/runtime capability is verified | No paid service, explicit opt-in, sandbox and resource tests |

## 5. Proposed staged delivery

### Stage 1 — integration design and contracts
- Finalize the module boundary and task state machine.
- Define task repository, clock, worker/lease, and structured plan ports.
- Reuse the existing Core lifecycle, policy, protected-operation, and audit contracts.
- Choose persistence against the already-configured database infrastructure; do not introduce a new paid vendor or service.
- Keep model inference disabled.

### Stage 2 — durable task engine
- Implement idempotent task submission and atomic claim/lease.
- Persist task transitions and attempts.
- Recover expired leases after process restart.
- Apply concurrency, request-size, runtime, and resource budgets.
- Integrate with Core shutdown and drain.

### Stage 3 — secure capability/tool execution
- Add a typed capability registry.
- Bind actor and tenant from trusted host context, never model/task payload.
- Route side effects only through Core protected operations.
- Add redacted append-only task audit events.
- Keep finance, payout, refund, settlement, credential, and irreversible actions denied or approval-gated by deterministic policy.

### Stage 4 — bounded autonomy and recovery
- Add structured planning and deterministic validation.
- Add bounded retries only for explicitly idempotent/recoverable operations.
- Add dead-letter and manual/Founder disposition for unrecoverable cases.
- Add health/readiness and anomaly signals.

### Stage 5 — model runtime adapter (separate enablement gate)
- Keep `DisabledModelPort` as default.
- A local model runtime may be added only after the actual host hardware, model license, resource limits, process isolation, and operational support are verified.
- No hosted inference API, paid endpoint, subscription, or new externally billed service is assumed.
- Model output never grants authority and never overrides deterministic policy.

### Stage 6 — verification and evidence
- Test exact commit SHA with unit, integration, security, migration, crash/restart, concurrency, tenant-isolation, cancellation and shutdown scenarios.
- Produce per-component evidence with test commands, results, limitations, and unresolved risks.
- CI green is necessary but not sufficient for engineering acceptance.

## 6. Non-negotiable invariants

1. Core Engine remains the sole lifecycle and policy authority.
2. No model output can authenticate, authorize, select a tenant, create grants, or change policy.
3. Every tool is explicitly registered, schema-validated, least-privilege and bounded.
4. Financial ledger, commission, payout, refund, settlement, and other irreversible actions remain deterministic and separately gated.
5. Task retries require idempotency and an explicit retry classification; never blindly repeat a side effect after an ambiguous outcome.
6. Secrets, credentials, raw prompts, customer PII, and arbitrary tool payloads are excluded from audit records.
7. Task storage is not treated as an audit log; audit is not used as a queue.
8. No new paid service, hosted model API, subscription, or paid infrastructure without separate explicit approval.
9. No merge, production migration, deployment, or activation of external/paid capabilities without explicit Founder authorization.
10. Do not expand the RINOVYX V1 business scope or rewrite healthy seller-panel/domain code.

## 7. Evidence and limitations

This is a source-level architecture audit of the stated commit. It establishes the existence and declared behavior of the inspected contracts and implementations; it does not claim that every test passed on this commit, that the production runtime is configured identically, or that RAC is implemented/production-ready.

Key inspected files:
- `src/core/core-engine.ts`
- `src/core/contracts.ts`
- `src/core/module-registry.ts`
- `src/core/event-bus.ts`
- `src/core/protected-operation-executor.ts`
- `src/core/guarded-memory-port.ts`
- `src/core/sqlite-memory-store.ts`
- `src/core/sqlite-audit-persistence.ts`
- `src/core/private-alpha-core.ts`
- `src/core/server-runtime.ts`
- `src/server.ts`
- `src/agent/agent-module.ts`
- `src/agent/agent-runtime.ts`
- `src/agent/agent-orchestrator.ts`
- `src/agent/task-planner.ts`
- `src/agent/model-port.ts`
- `src/agent/rinovyx-agent-catalog.ts`
- `src/agent/rinovyx-agent-operation-gateway.ts`
- `src/core/rinovyx-local-agent-orchestrator.ts`

No runtime configuration, secret, production data, or paid provider was changed during this audit.
