# RINOVYX Self-Hosted AI & Storage Infrastructure — V1

## Decision

RINOVYX V1 includes the software architecture and implementation foundations for a self-hosted AI compute and storage environment. The product must not require a third-party hosted LLM, hosted vector memory, external task queue, hosted object store, or external observability service for its core operation.

This is an architectural commitment, not a claim that production hardware has already been purchased, provisioned, or benchmarked.

## Host autonomy foundation implemented in this branch

- `src/infrastructure/host-capability-discovery.ts` performs read-only discovery of Linux/OS identity, CPU count, system RAM, filesystem capacity and common GPU device presence. It does not invoke shell commands, install packages, modify the host or contact a remote service.
- `src/infrastructure/host-readiness.ts` evaluates discovered capacity against an explicit baseline and reports `ready`, `constrained` or `insufficient`. It is advisory and performs no provisioning.
- Tests cover GPU path classification, missing storage metadata, baseline capacity and optional GPU requirements.
- This is the first safe bootstrap layer, not a complete host installer or production host controller. Provisioning, service supervision, network configuration and backup automation remain later implementation gates.

## External dependency policy

The binding inventory and implementation rules are maintained in [RINOVYX External Dependency Boundary — V1](./RINOVYX-EXTERNAL-DEPENDENCY-BOUNDARY-V1.md). In summary, application hosting is the only general-purpose infrastructure service intended to be procured externally. Application APIs, business logic, agent engines, memory, task coordination, observability and file storage are RINOVYX-owned or self-hosted.

Mandatory real-world edge systems (bank/payment rails, telecom delivery, internet transit, DNS/domain registration, public TLS trust and social platforms when explicitly used) remain external integrations behind replaceable adapters. They must not become the source of truth for RINOVYX business logic or customer data. This is not a claim that the physical world can be made dependency-free.

## V1 delivery boundary

Included in V1:
- A provider-neutral inference port with a self-hosted/local runtime as the production direction.
- A server-side model registry and capability policy; clients cannot choose arbitrary model endpoints, headers, credentials, or provider URLs.
- A local/self-hosted model adapter boundary with bounded timeouts, concurrency, output limits, cancellation semantics and explicit unavailable/unknown outcomes.
- A resource manager contract for CPU, RAM, GPU/VRAM, model residency, concurrency, per-tenant quotas and back-pressure.
- PostgreSQL as the authoritative relational store, using the existing tenant transaction and RLS boundaries.
- A storage port for large binary assets, with a self-hosted filesystem implementation as the initial baseline and a compatible self-hosted object-storage implementation as a future deployment option.
- File metadata, tenant ownership, content hashes, size/type validation, access policy, quotas, retention and backup/restore contracts.
- Operational health, metrics, structured logs and diagnostics that can run locally or on infrastructure controlled by RINOVYX.
- Capacity tests and a hardware sizing report based on measured workloads before any infrastructure purchase.

Not included as a V1 dependency:
- Hosted LLM APIs or paid inference subscriptions.
- Third-party task queues or hosted memory.
- Third-party object storage or observability SaaS.
- Automatic cloud GPU provisioning.
- A promise of unlimited storage, unlimited inference or zero operating cost.

## Runtime architecture

The runtime is split into five layers:

1. **RINOVYX Core Engine** — authentication, tenant identity, authorization, authoritative business data, policy enforcement and platform lifecycle.
2. **RINOVYX Intelligence Core** — model routing, inference admission control, resource accounting, shared safety controls, evaluation and observability.
3. **Persona engines** — HANA, HAMID and RINA keep independent policies, context, memory namespaces, tools, evaluation suites and lifecycle boundaries. Shared compute does not imply shared persona memory.
4. **Inference runtime** — a replaceable adapter to a model process controlled by RINOVYX. The initial local development setup may use the already available local runtime; this document does not authorize reinstalling models, downloading new weights, or changing that setup.
5. **Persistence and blob storage** — PostgreSQL for structured authoritative records; self-hosted file/object storage for large binary content. Database rows hold metadata and references, not large image/video payloads.

## Inference contract and isolation

- Only server-configured local/private model endpoints may be used by the self-hosted adapter. Never accept a model URL or provider credentials from an HTTP request, tenant setting or prompt.
- Bind model selection to an allowlisted server-side model registry and capability profile.
- Enforce prompt/output size, request timeout, concurrency and resource limits before dispatch.
- Reserve task and usage metadata before dispatch where the operation requires durable tracking.
- Never automatically replay a task whose model outcome is unknown. Reconcile first.
- Keep tenant and persona context derived from authenticated server state, not caller-provided authority.
- Do not train shared models on customer/store data by default. Any future training pipeline requires explicit governance, consent, data minimization and isolation.
- A model process failure must not take down the Core Engine or other persona engines.

## Capacity and model tiers

Model tiers are logical profiles, not preselected purchases:
- **Compact:** low memory footprint, latency-sensitive routine tasks and constrained hardware.
- **Balanced:** higher quality for normal persona conversations and marketing tasks.
- **Advanced:** larger model/context or higher-throughput profile when measured hardware capacity permits.

The model registry records each profile's memory estimate, context limit, concurrency ceiling, supported tasks, quantization/build identifier and evaluation results. The runtime must reject a profile that exceeds currently available capacity rather than overcommit GPU memory or destabilize the host.

HANA, HAMID and RINA may share a loaded model process while retaining independent persona engines and policy/memory boundaries. Separate physical GPUs or model instances are not a V1 requirement.

## Storage architecture

- PostgreSQL remains the source of truth for users, tenants, permissions, products, orders, task metadata and file metadata.
- Large images, videos, documents and generated assets are stored as blobs outside relational rows.
- Every blob has a tenant-scoped owner, opaque identifier, byte size, MIME/type validation, cryptographic content hash, creation metadata and lifecycle state.
- Access to blobs is mediated by authenticated application authorization; filesystem paths and object keys are never accepted as trusted user input.
- Enforce per-tenant storage quotas, upload limits, safe file type handling, malware-scanning integration points and retention rules.
- Use atomic writes (temporary file then commit/rename), checksum verification and safe deletion/retention workflows.
- Encrypt sensitive data at rest where supported by the deployment substrate; keep keys outside the repository and rotate them through an operational key-management procedure.
- Backups must be encrypted, tested by restore drills and stored separately from the primary failure domain. A backup that has not been restored in a test is not considered verified.
- Do not claim unlimited capacity. Capacity is bounded by disks, memory, bandwidth, backup windows and restore time.

## Resource management

The Intelligence Core owns a resource admission interface that accounts for:
- CPU and system RAM;
- GPU/VRAM availability and model residency;
- active inference count and per-model concurrency;
- per-tenant fairness and quotas;
- request priority, timeout and cancellation;
- overload response and graceful degradation.

The initial scheduler may run in-process with durable metadata in the existing PostgreSQL database. It must not depend on a hosted queue. Multi-process coordination and worker leases are required before horizontally scaling task execution.

## Deployment independence

The application must remain operable without Cloudflare Workers, hosted inference APIs, external queue products, hosted vector databases or hosted object stores. Domain registration, internet transit, banking/payment rails, SMS and social-network APIs are separate edge integrations and cannot be made independent by application architecture alone.

A local development environment is not proof of production readiness. Production self-hosting requires measured hardware, network, power, backup, security and operational capacity.

## Measurement before procurement

No new server, GPU, API subscription, model download or paid service is authorized by this design. Before procurement, run reproducible benchmarks on the currently available environment and record:
- p50/p95 latency by persona and task type;
- tokens per second and output quality;
- peak and steady-state RAM/VRAM;
- model load/unload time and concurrent-session capacity;
- CPU/GPU utilization and thermal stability;
- PostgreSQL query/storage growth;
- blob throughput, disk growth and backup/restore duration;
- behavior under overload, process crash and storage outage.

Only measured results may determine a later hardware configuration. Avoid speculative maximum-capacity claims.

## Required acceptance tests

1. Core product flows run with external LLM, queue, memory, blob-storage and observability SaaS endpoints unavailable.
2. A blocked or unreachable local model fails with a bounded, explicit status and does not crash the platform.
3. No arbitrary endpoint, provider credential or model override can be supplied by a tenant or client.
4. Tenant and persona isolation holds across inference context, memory, task metadata, blob access, cache keys and logs.
5. Resource limits prevent GPU/CPU/RAM overcommit; overload returns controlled back-pressure.
6. Unknown inference outcomes remain unresolved and are not auto-replayed.
7. Blob uploads enforce ownership, size/type limits, checksums and atomic persistence.
8. Backup restore drills verify relational data and blob references together.
9. Model/profile upgrades are versioned, evaluated and reversible.
10. No external service outage can silently authorize data loss, cross-tenant access or duplicate financial/business actions.

## V1 status vocabulary

- **Designed:** contract and boundaries documented.
- **Implemented:** code exists behind a controlled interface.
- **Validated locally:** tests/benchmarks passed in a reproducible local environment.
- **Production-ready:** deployment, security, capacity, backup/restore and operational acceptance gates passed.

Do not label the infrastructure self-hosted or autonomous in production until the relevant gates have passed.
