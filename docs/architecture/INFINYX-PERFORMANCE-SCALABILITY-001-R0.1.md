# INFINYX — Performance & Scalability Architecture R0.1

- Document ID: INFINYX-PERFORMANCE-SCALABILITY-001
- Version: R0.1
- Date: 2026-12-01
- Status: DRAFT — CONCEPTUAL ARCHITECTURE
- Provenance: Consolidated from recorded Founder decisions and prior design summaries; not represented as verbatim recovered source.
- Implementation status: Not asserted. No implementation or test execution is evidenced by this document.

## Strategy
Retain the Modular Monolith until measured operational or organizational evidence justifies extraction. Avoid premature microservices.

## Performance domains
API request controls; module boundaries; query/index tuning; Ledger transaction integrity; Commission determinism; event processing; reporting isolation; bounded AI workloads.

## Concurrency
Explicitly test multi-store sales, global five-unit cap, duplicate financial commands, settlement/admission races, corrections, and concurrent access. Use database transactions, unique constraints, idempotency, atomic capacity reservation, and fit-for-purpose locks. An in-memory counter is insufficient for a global cap.

## Overload behavior
Rate-limit and shed noncritical work first; preserve financial/security priorities; fail closed if global capacity is uncertain; throttle background tasks; never silently drop committed events; recover gradually.

## Event processing
Transactional Outbox; idempotent consumers; duplicate/out-of-order handling; DLQ; controlled replay; observable queue lag. An in-memory Event Bus is not a durable Outbox.

## Measurement
Load, stress, spike, and soak tests. Measure RPS, P50/P95/P99, error rate, CPU/RAM, DB connections, queue lag, successful financial transactions, duplicate effects, and reconciliation discrepancies.

## Multi-tenant readiness
Single-Tenant v1 remains the scope. Prepare server-side context, tenant data separation, global capacity semantics, fair resource allocation, scoped reports, and cross-tenant concurrency tests.

## Open decisions
User/concurrency/TPS targets, DB capacity, API latency, worker counts, event retention, SLOs, and scaling thresholds must follow measured baselines.

## Governance boundary
This document is documentation-only. It does not authorize code, schema, database, runtime, provider, Agent, production financial changes, merge, release, or deployment. Founder approval and independent review remain required.
