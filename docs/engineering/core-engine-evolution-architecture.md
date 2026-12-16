# Core Engine Evolution Architecture

Status: Architecture direction for RINOVYX / INFINYX Core Engine  
Applies to: `hamidyaghobi70-beep/infinyx`  
Current implementation baseline: Core Engine v1 hardening branch / PR #278  
Decision type: Forward-compatible design constraints; not authorization to merge, release, or deploy.

## 1. Product and engineering intent

Build a Core Engine that can support a much larger technology platform over time without requiring a destructive rewrite. The engine must remain small enough to operate reliably in the current modular-monolith deployment, while its contracts allow selected capabilities to move behind remote adapters or separate services when measured scale, isolation, or availability requirements justify that change.

"Future-ready" means stable boundaries, explicit contracts, replaceable infrastructure, tenant isolation, observability, controlled evolution, and reversible decisions. It does not mean implementing distributed systems, microservices, or speculative abstractions before the product needs them.

## 2. Non-negotiable architecture principles

1. **Modular monolith first.** Keep one deployable application and clear module boundaries until independent scaling, fault isolation, team ownership, or deployment cadence creates evidence for extraction.
2. **Ports and adapters.** Domain capabilities depend on interfaces owned by the Core/domain layer. PostgreSQL, queues, object storage, payment providers, AI providers, and external APIs are adapters. Infrastructure must not leak into domain contracts.
3. **Stable, versioned contracts.** Public module, event, policy, persistence, and provider contracts must be explicit, validated at runtime, and evolved additively where possible. Breaking changes require a versioned migration plan and compatibility tests.
4. **Capability-based access.** Modules receive only the capabilities they need. No ambient database connection, unrestricted filesystem, arbitrary network access, or global service locator in module code.
5. **Tenant isolation by construction.** Tenant and actor context must be explicit and immutable across requests, jobs, events, memory, audit records, and provider calls. Every persistence adapter must enforce tenant scope; authorization must never rely only on UI filtering.
6. **Fail closed for security; degrade deliberately for availability.** Authorization, payment state, tenant boundaries, and financial evidence fail closed. Non-critical analytics or recommendations may degrade only under documented policies.
7. **Observable by default.** Every lifecycle transition, job, policy decision, external-provider call, and financial state transition needs correlation identifiers, structured logs, metrics, and trace context without leaking secrets or personal data.
8. **Idempotency and recovery.** Any operation that may be retried must define its idempotency key, durable state transition, retry policy, timeout, and reconciliation path.
9. **Data is a contract.** Schema changes are additive-first, migration-safe, tenant-aware, auditable, and reversible where practical. Do not couple persisted data to in-memory class layouts.
10. **Security and privacy are architecture properties.** Secrets are injected through managed configuration, rotated, and never committed. Sensitive fields are classified, minimized, encrypted where appropriate, and subject to retention/deletion rules.
11. **No silent side effects.** Registering a module or evaluating a policy must not unexpectedly send messages, charge money, publish externally, or execute arbitrary tools.
12. **Evidence before complexity.** Introduce queues, caches, sharding, multi-region, service extraction, or plugin ecosystems only after measurable bottlenecks or isolation requirements justify them.

## 3. Target logical architecture

The following layers are logical boundaries, not a mandate to create separate deployables:

- **Composition / Runtime:** process startup, configuration validation, dependency wiring, readiness, graceful shutdown, and health endpoints.
- **Core Kernel:** module registry, dependency graph, lifecycle state machine, capability issuance/revocation, policy boundary, event contracts, protected-operation admission/drain, and resource limits.
- **Application capabilities:** seller, catalog, orders, inventory, payments, settlement, complaints, marketing, and AI-assisted product marketing. Each owns its use cases and invariants.
- **Domain model:** business rules and state transitions, independent of HTTP, database vendors, AI providers, and UI.
- **Ports:** typed contracts for repositories, event publication, clock, ID generation, object storage, payment, messaging, AI inference, and external integrations.
- **Adapters:** PostgreSQL, local/in-memory test adapters, Iranian payment/banking providers, object storage, queues, AI providers, HTTP APIs, and telemetry exporters.
- **Delivery interfaces:** HTTP API, background workers, scheduled jobs, admin operations, and future partner APIs. They call application capabilities; they do not contain business rules.

Dependency direction is inward: delivery and infrastructure depend on application/domain contracts; domain code never imports delivery or vendor-specific adapters.

## 4. Core Engine responsibilities and boundaries

The Core Engine should own:
- deterministic module registration and dependency resolution;
- lifecycle transitions with bounded startup, drain, rollback, and shutdown;
- scoped capability creation, revocation, and admission control;
- policy evaluation as a separate boundary from operation execution;
- bounded event dispatch and explicit delivery semantics;
- resource budgets and safe concurrency limits;
- health/readiness aggregation and lifecycle observability.

The Core Engine should not become:
- the owner of every business rule or database query;
- a generic workflow language or arbitrary code execution host;
- a replacement for PostgreSQL transactions or durable queues;
- a place to store all application state in process memory;
- a direct dependency on one payment, AI, cloud, or messaging vendor.

Business modules own business invariants. Adapters own vendor-specific protocols. The Core coordinates lifecycle and safe capabilities; it does not absorb all application responsibilities.

## 5. Contracts that must remain extensible

### Module contract
Keep module identity, version, declared dependencies, required capabilities, lifecycle hooks, and health contribution explicit. Add optional metadata only through validated, backward-compatible fields. A future module API version must be negotiated or rejected clearly; never guess compatibility.

### Capability contract
Capabilities must be least-privilege, scoped to module and tenant, revocable, bounded by quotas/timeouts, and testable without production infrastructure. Remote capability adapters may be introduced later without changing domain use cases.

### Event contract
Every event needs a stable name, schema version, event ID, occurrence time, tenant scope where relevant, correlation/causation IDs, and a documented payload classification. Distinguish:
- in-process notification (best-effort, process-local);
- durable domain/integration event (persisted transactionally and delivered asynchronously).

Do not treat the current in-memory EventBus as durable delivery. Before external side effects depend on events, implement a transactional outbox, idempotent consumers, bounded retries, dead-letter handling, replay controls, and tenant-aware authorization.

### Persistence contract
Repositories expose domain-oriented operations and transaction boundaries. Database-specific SQL, row locking, and migrations stay in adapters. Cross-aggregate invariants must use explicit transactions or durable workflows, not a sequence of unprotected reads and writes.

### Provider contract
Payments, banking, AI, messaging, and storage use provider-neutral ports with provider-specific adapters. Preserve provider request IDs, idempotency keys, normalized outcomes, raw evidence references, timeout behavior, and reconciliation status. Unknown payment outcomes must never be treated as success or failure without reconciliation.

### Policy contract
Policy evaluation remains separate from execution. Policy inputs and outputs are validated and versioned. Every protected operation records the policy result and the identity/context needed for audit. No agent/tool execution is enabled merely by adding a policy provider.

## 6. Reliability, security, and operations requirements

- Readiness is published only after all required Core and application modules are fully running and critical dependencies are usable.
- Liveness must not depend on every optional provider being healthy; readiness and degraded capability status are reported separately.
- Startup and shutdown use bounded deadlines, deterministic ordering, idempotent cleanup, and explicit unresolved states. Never report a clean stop when a hook or active operation remains unresolved.
- Background work has bounded concurrency, leases or equivalent ownership, retry ceilings, idempotency, cancellation, and stale-job recovery.
- All external calls have explicit connect/request deadlines, bounded retries with jitter where safe, circuit-breaking only where semantics permit, and sanitized error mapping.
- Audit trails for financial and security-sensitive actions are append-only or otherwise tamper-evident; corrections are represented as new records, not destructive edits.
- Secrets, access tokens, bank credentials, and raw personal data must not appear in logs, events, metrics labels, or exception messages.
- Resource limits cover module count, dependency depth, event subscribers, dispatch concurrency, payload size, memory access, protected operations, and child work. Limits must be configurable within safe hard ceilings.
- Operational controls include migration status, dependency health, queue depth/age, failed jobs, provider latency/error rates, policy denials, shutdown duration, and unresolved lifecycle state.

## 7. Evolution path

### Phase A — Harden the kernel (current)
- Finish security boundary and AbortSignal hardening.
- Complete cross-platform CI and dependency audit.
- Verify lifecycle, rollback, cleanup retry, memory revocation, event limits, and bounded shutdown.
- Keep current in-process deployment; do not introduce speculative distributed infrastructure.
- Record architecture decisions and compatibility guarantees.

**Exit gate:** all required CI platforms pass on the exact reviewed SHA; independent review findings are resolved; lifecycle and security invariants have regression tests.

### Phase B — Production application foundation
- Define module ownership and dependency rules for each business capability.
- Add contract tests for module boundaries and tenant-scoped repositories.
- Add structured tracing/correlation, metrics, health/readiness, and operational dashboards.
- Add database migration compatibility checks and tested backup/restore procedures.
- Introduce durable outbox and worker processing only for workflows that require reliable asynchronous delivery.

**Exit gate:** critical seller/order/payment workflows are tenant-safe, auditable, idempotent, recoverable, and observable in staging.

### Phase C — Growth and provider resilience
- Add provider adapters behind stable ports; test provider failover and reconciliation.
- Separate high-volume background workers from HTTP serving when resource contention is measured.
- Add cache/read models only for demonstrated hot paths, with explicit invalidation and consistency rules.
- Add quotas and usage accounting per tenant/module/provider.

**Exit gate:** production metrics identify a real bottleneck and load tests demonstrate that the proposed change addresses it without weakening correctness.

### Phase D — Selective distribution
- Extract a capability into a service only when independent scaling, fault isolation, compliance, or team ownership warrants it.
- Preserve contract versioning, tenant context, idempotency, tracing, and transactional boundaries across the network.
- Introduce queues, service discovery, distributed coordination, and multi-region only with operational ownership and failure-mode tests.

**Exit gate:** service extraction has a measured business/operational benefit, rollback path, SLO, runbook, and tested degraded-mode behavior.

## 8. Architecture decision records required before major expansion

Create a short ADR before:
- adding a new persistence or messaging technology;
- making a module contract breaking change;
- introducing distributed events or remote module execution;
- adding a new AI/payment/banking provider;
- changing tenant identity propagation;
- adding cache, search index, multi-region, or service extraction;
- changing financial evidence, ledger, settlement, or audit semantics.

Each ADR records context, decision, alternatives, security/tenant impact, failure modes, migration/rollback, measurable reason, and acceptance tests.

## 9. Explicit non-goals for the current Core Engine completion

- No microservices rewrite.
- No arbitrary third-party runtime plugin loading.
- No generic agent/tool execution platform.
- No premature Kubernetes, service mesh, distributed cache, or multi-region architecture.
- No vendor lock-in in domain contracts.
- No bypass of authentication, authorization, tenant isolation, RLS, or financial audit boundaries.
- No merge, release, or deployment as part of this architecture document.

## 10. Definition of "ready to grow"

The Core Engine is ready to support future expansion when:
1. module boundaries and dependency direction are enforceable by tests;
2. contracts are validated, versioned, and backward-compatible by policy;
3. tenant and actor context cannot be silently lost across any execution path;
4. every retriable side effect is idempotent and recoverable;
5. lifecycle, events, memory, and child work are bounded and observable;
6. persistence and provider adapters can be replaced without rewriting domain rules;
7. migrations, backups, restore, and rollback are rehearsed;
8. operational metrics—not intuition—determine when to add infrastructure or split services.
