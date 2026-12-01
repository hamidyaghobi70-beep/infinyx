# INFINYX — Observability & Operational Intelligence Architecture R0.1

- Document ID: INFINYX-OBSERVABILITY-ARCH-001
- Version: R0.1
- Date: 2026-12-01
- Status: DRAFT — CONCEPTUAL ARCHITECTURE
- Provenance: Consolidated from recorded Founder decisions and prior design summaries; not represented as verbatim recovered source.
- Implementation status: Not asserted. No implementation or test execution is evidenced by this document.

## Purpose
Provide measurable operational visibility without granting monitoring systems authority to mutate financial state.

## Signals
Metrics, structured logs, distributed traces, and alerting. Propagate traceId/correlationId and relevant operation IDs across module boundaries.

## Health
Separate liveness, readiness, and dependency health. A live process is not proof of financial correctness.

## Metrics
Use latency percentiles (P50/P95/P99), traffic, errors, saturation, and RED/USE patterns. Domain metrics cover Core, Identity, Sales, Commission, Ledger, Settlement, Risk, Database, and any future Agent Runtime.

## Financial monitoring
Read-only visibility for sales, units under global cap, obligations, commissions, settlements, UNKNOWN_OUTCOME, Ledger discrepancies, refunds, and provider reconciliation. Monitoring cannot approve, pay, release capacity, or mutate Ledger.

## Alerts
Each alert includes alertId, severity, source, detectedAt, correlationId, evidence, owner, status, and resolution. Severity taxonomy must align with Incident Response.

## Privacy
No tokens, passwords, payment secrets, or unnecessary personal data in telemetry. Apply minimization, access scoping, retention policy, and configuration audit. Monitoring failure must not silently disable financial controls.

## Tooling candidates
OpenTelemetry, Prometheus, Grafana, Loki/OpenSearch, Tempo, Sentry, Alertmanager are candidates only; no tool selection is final.

## SLI/SLO/SLA
Distinguish measured SLI, internal SLO target, and external SLA. Set targets only after baseline measurement.

## Acceptance tests
Correlation across requests; alert deduplication; telemetry access control; sensitive-data scrubbing; missing telemetry detection; financial dashboard read-only enforcement; retention and audit.

## Governance boundary
This document is documentation-only. It does not authorize code, schema, database, runtime, provider, Agent, production financial changes, merge, release, or deployment. Founder approval and independent review remain required.
