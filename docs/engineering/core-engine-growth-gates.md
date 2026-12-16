# Core Engine Growth Gates

Status: engineering assessment; gaps are intentional release gates, not claims of production readiness.  
Related design: [Core Engine Evolution Architecture](./core-engine-evolution-architecture.md)  
Implementation branch: `work/rinovyx-core-engine-completion-20261215`

## Purpose

Translate the future architecture into concrete gates. This document distinguishes what the current Core Engine already guarantees from what must be added before larger workloads or production-sensitive capabilities are enabled.

## Current foundations verified in source

- Module registration snapshots metadata and lifecycle hooks, rejects proxies/accessors at the trust boundary, validates dependency declarations, and bounds the registry at 256 modules, 64 dependencies per module, and 4,096 total dependency edges.
- Dependency resolution is deterministic for the registered order, dependency-first, and rejects missing dependencies and cycles. The current bounded registry keeps the recursive traversal bounded; if module ceilings are raised, replace or revalidate traversal depth before increasing the ceiling.
- Core lifecycle exposes explicit states and bounded shutdown/cleanup behavior. Shutdown does not claim success when protected operations, policy evaluations, module hooks, or memory drains remain unresolved.
- The in-memory EventBus is process-local, snapshots subscribers, dispatches handlers concurrently, waits for completion, and aggregates failures. Its close-and-drain lifecycle rejects new subscriptions/publications synchronously and waits for already-admitted dispatches. Core shutdown closes event admission before policy/protected-operation draining and module cleanup; therefore stop hooks must not publish final events (required final events must be published before shutdown begins). Injected EventBus adapters that omit the optional close-and-drain capability do not provide this guarantee and must not be used where graceful event draining is required. This remains non-durable messaging.
- Policy evaluation is separate from execution and defaults to deny. The fail-closed wrapper validates requests and decisions, bounds evaluation time, and requests cooperative cancellation.
- Module memory access is capability-scoped through GuardedMemoryPort, with tenant scoping, policy checks, audit acknowledgement, input validation, and no object aliasing.
- Versioned memory operations define compare-and-set semantics. The opt-in SQLite adapter is local/single-process and stores plaintext JSON; it is not production-approved.

## Gaps that block production-sensitive expansion

| Area | Current limitation | Required gate before expansion |
|---|---|---|
| Identity and tenant context | Core v1 does not authenticate principals; trusted composition must supply actor/tenant scope. | Integrate authenticated identity at the composition boundary; prove tenant context cannot be supplied or overridden by modules, jobs, or request payloads. |
| Event lifecycle and durability | The built-in in-memory EventBus now closes admission and drains admitted dispatches under the shared Core shutdown deadline. It is not durable. Custom adapters without close-and-drain remain outside this guarantee. | Require a close-and-drain-capable adapter for graceful event shutdown; publish required final events before shutdown begins. Add a transactional outbox, durable delivery, idempotent consumers, bounded retry/dead-letter policy, replay controls, and tenant-aware authorization before events trigger external side effects. |
| Memory persistence | SQLite is local, single-process, plaintext, and lacks production key/retention/backup controls. | Approved classification, encryption/key custody/rotation, durable tamper-evident audit, retention/deletion, backup/restore, schema envelope and migration tests. |
| Memory resource controls | Per-value size is bounded, but per-tenant storage quotas and backend operation deadlines are not provided by the guard. | Add measured per-tenant quotas, bounded backend operations, cancellation semantics, and load tests before multi-tenant production use. |
| Policy cancellation | Cancellation is cooperative; a delegate may ignore its signal and continue consuming resources. | Keep execution-sensitive integrations disabled until evaluators are isolated or demonstrably bounded, with unresolved work tracked and resource use capped. |
| Observability | Lifecycle and errors are represented in code, but a complete production telemetry/SLO layer is not established by this Core baseline. | Structured logs, trace/correlation propagation, metrics, alert thresholds, health/readiness semantics, and secret/PII redaction tests. |
| Background jobs | Protected child work has lifecycle controls, but no general durable job queue is implied by the Core contract. | For durable work, add leases/ownership, idempotency, bounded concurrency, retry ceilings, stale-job recovery, cancellation, and operator reconciliation. |
| Provider integrations | Provider-neutral architecture is a target; no production guarantee follows from an interface alone. | Each payment, bank, AI, messaging, and storage adapter needs contract tests, timeouts, idempotency, normalized outcomes, evidence retention, and reconciliation. |
| Module evolution | Module version metadata exists, but a cross-module API compatibility negotiation system is not established. | Define explicit module contract/API versioning and compatibility policy before independently versioned third-party or remote modules are supported. |

## Ordered implementation sequence

1. Finish current Core Engine security and lifecycle acceptance on the exact reviewed commit, including the complete Linux/Windows/macOS CI matrix and independent review.
2. Complete EventBus lifecycle acceptance: verify close-and-drain behavior, deadline timeout/retry, and the explicit rule that stop hooks cannot publish after shutdown admission closes. Require capable adapters in production composition. Then add architecture conformance tests for dependency direction, tenant-context propagation, capability scoping, and module contract compatibility. Do not raise current module/resource ceilings without measurements.
3. Establish telemetry and readiness semantics before adding more production modules.
4. Approve memory security decisions before enabling durable or sensitive memory in production.
5. Implement durable outbox/worker infrastructure only for workflows whose business correctness requires reliable asynchronous delivery.
6. Add provider adapters one at a time, beginning with contract tests and reconciliation semantics; never treat an unknown external outcome as success.
7. Consider service extraction only after metrics show a real scaling, availability, compliance, or ownership requirement.

## Explicitly disabled until their gates pass

- Agent or arbitrary tool execution.
- External side effects triggered by the in-process EventBus.
- Production use of plaintext SQLite memory.
- Unbounded or unaudited background work.
- Cross-tenant shared caches or memory.
- Remote module loading or arbitrary third-party plugins.
- Microservice extraction without a measured requirement.

## Acceptance rule

A gap is closed only when its implementation, regression tests, operational evidence, and independent review exist on the same reviewed commit. A design document or green CI alone does not establish production readiness. Merge, release, and deployment remain separate approval decisions.
