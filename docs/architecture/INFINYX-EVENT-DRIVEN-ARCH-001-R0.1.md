# INFINYX — Event-Driven Architecture R0.1

- Document ID: INFINYX-EVENT-DRIVEN-001
- Version: R0.1
- Date: 2026-12-01
- Status: DRAFT — CONCEPTUAL ARCHITECTURE
- Provenance: Consolidated from recorded Founder decisions and prior design summaries; not represented as verbatim recovered source.
- Implementation status: Not asserted. No implementation or test execution is evidenced by this document.

## Purpose and principles
Enable reliable module communication while retaining the Modular Monolith. Domain modules own their events. Events are immutable once published; business state and Outbox are persisted atomically; consumers are idempotent; ordering is scoped only where needed; publication is not approval.

## Flow
Domain module → application transaction (business state + Outbox) → Outbox publisher → optional broker → consumers such as Commission, Reporting, Risk, and Notification.

## Event envelope
eventId, eventType, eventVersion, aggregateId, aggregateVersion, occurredAt, recordedAt, correlationId, optional causationId, optional tenantId, producer, payload.

## Candidate events
UserRegistered, MembershipChanged, StoreActivated, StoreRestricted, SaleCreated, SaleApproved, SaleCancelled, CapacityReserved, CapacityReleased, CommissionCalculated, CommissionObligated, LedgerTransactionPosted, LedgerAdjustmentRecorded, SettlementRequested, SettlementConfirmed, RefundApproved, RefundRecorded, RiskCaseOpened, RiskReviewCompleted, SensitiveActionRecorded.

## Outbox and Inbox
Outbox is committed in the same DB transaction as owned business state. Publisher runs only after commit. Inbox deduplicates by unique (consumer_id,event_id); consumer state and Inbox processing should be atomic.

## Ordering and failure
No global ordering guarantee. Use aggregateVersion for per-aggregate sequencing; handle gaps and stale/out-of-order events. Retry publication safely; quarantine invalid schemas; bounded consumer retry; DLQ and controlled replay. Financial side effects remain idempotent.

## Financial boundary
SettlementRequested is not payment. SettlementConfirmed may be preliminary. Ledger writes remain owner-controlled. Consumers cannot independently initiate payment. UNKNOWN_OUTCOME is preserved.

## Technology
PostgreSQL Outbox/Inbox first. NATS or another broker only if a real cross-process/distributed need is established; no immediate broker requirement.

## Acceptance tests
Atomic commit; publisher interruption; duplicate delivery; out-of-order event; schema mismatch; consumer recovery; DLQ/replay; financial duplicate effects; tenant isolation; UNKNOWN_OUTCOME; consumer authorization.

## Governance boundary
This document is documentation-only. It does not authorize code, schema, database, runtime, provider, Agent, production financial changes, merge, release, or deployment. Founder approval and independent review remain required.
