# INFINYX — Financial Transaction Foundation R0.1

- Document ID: INFINYX-FINANCIAL-TRANSACTION-001
- Version: R0.1
- Date: 2026-12-01
- Status: DRAFT — CONCEPTUAL ARCHITECTURE
- Provenance: Consolidated from recorded Founder decisions and prior design summaries; not represented as verbatim recovered source.
- Implementation status: Not asserted. No implementation or test execution is evidenced by this document.

## Purpose
Define the consistency boundary for financial commands across application modules.

## Command lifecycle
A financial command is validated, assigned a stable operation/idempotency identity, and processed within a database transaction. The transaction must atomically persist applicable business state, Ledger entries, Audit evidence, and an Outbox record. Publication occurs only after commit.

## Invariants
- A command has one stable operation identity across retries and outcome resolution.
- The same idempotency key and canonical payload returns the prior result.
- Reusing a key with a different canonical payload is rejected and audited.
- Ledger, Audit, and Outbox writes required by a command share the transaction boundary.
- No external side effect is represented as committed solely because an HTTP request returned success.
- UNKNOWN_OUTCOME is preserved until authoritative evidence resolves it.

## States
RECEIVED, VALIDATED, PROCESSING, COMMITTED, REJECTED, UNKNOWN_OUTCOME. State transitions are explicit, auditable, and concurrency-safe.

## Recovery
Do not create a new operation ID or blindly retry after an ambiguous commit/provider result. Resolve using the same operation ID and database/provider evidence. Outbox publisher retries are safe only with idempotent consumers.

## Relationship to existing code
The previously reviewed withTenantTransaction boundary is not, by itself, a complete Financial Unit of Work. A process-local Event Bus is not a durable transactional Outbox.

## Acceptance tests
Atomic rollback of business/Ledger/Audit/Outbox; duplicate command; key/payload mismatch; concurrent same-key requests; process crash before/after commit; publisher interruption; unknown outcome resolution.

## Open decisions
Isolation level, ORM/SQL boundary, transaction timeout, canonical payload specification, and operational reconciliation owner require implementation-level review.

## Governance boundary
This document is documentation-only. It does not authorize code, schema, database, runtime, provider, Agent, production financial changes, merge, release, or deployment. Founder approval and independent review remain required.
