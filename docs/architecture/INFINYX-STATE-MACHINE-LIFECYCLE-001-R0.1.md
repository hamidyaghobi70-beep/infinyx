# INFINYX — State Machine & Lifecycle Architecture R0.1

- Document ID: INFINYX-STATE-MACHINE-001
- Version: R0.1
- Date: 2026-12-01
- Status: DRAFT — CONCEPTUAL ARCHITECTURE
- Provenance: Consolidated from recorded Founder decisions and prior design summaries; not represented as verbatim recovered source.
- Implementation status: Not asserted. No implementation or test execution is evidenced by this document.

## Purpose
Standardize lifecycle transitions, authorization, audit, and concurrency rules across core entities.

## Proposed lifecycles
User: INVITED, REGISTERED, VERIFICATION_PENDING, ACTIVE, RESTRICTED, DEACTIVATED. User identity is distinct from Membership.
Store: DRAFT, PENDING_REVIEW, ACTIVE, RESTRICTED, SUSPENDED, CLOSURE_PENDING, CLOSED. Obligations survive closure; ownership transfer requires checks.
Sale: CREATED, VALIDATING, PENDING_CONFIRMATION, APPROVED, REJECTED, with exceptional CANCELLED, PARTIALLY_REFUNDED, REFUNDED, DISPUTED, RECONCILIATION_REQUIRED. Sale and payment states are distinct.
Admission: OPEN, LIMIT_REACHED, RECOVERY_REQUIRED, SYSTEM_HOLD.
Commission: CALCULATED, VALIDATED, APPROVED, OBLIGATED, SETTLEMENT_PENDING, SETTLED, ADJUSTMENT_REQUIRED, REVERSED.
Settlement: ELIGIBLE, APPROVAL_PENDING, PROCESSING, PROVIDER_CONFIRMED, RECONCILIATION_PENDING, SETTLED; exceptional UNKNOWN_OUTCOME, REJECTED, FAILED, RECONCILIATION_REQUIRED, REVERSED.
Risk case: OPEN, TRIAGED, UNDER_REVIEW, EVIDENCE_REQUIRED, ACTION_PROPOSED, HUMAN_REVIEW, RESOLVED, APPEALED.

## Transition contract
Each transition records entityId, from/to, actorId, reason, correlationId, occurredAt, and evidenceReferences. Enforce authorization, valid transition graph, idempotency, concurrency control, and append-only history.

## Special rules
Provider confirmation is not final settlement. UNKNOWN_OUTCOME remains explicit. Refund and adjustment are distinct. AI cannot prove fraud or autonomously impose restrictions. Closure does not erase obligations.

## Acceptance tests
Invalid transition rejection; unauthorized transition; duplicate transition; concurrent state changes; stale event cannot overwrite newer state; history completeness; appeal path; tenant isolation.

## Open decisions
Final state names, transition authority matrix, expiry/time semantics, partial refund behavior, and domain-specific exception policies require review.

## Governance boundary
This document is documentation-only. It does not authorize code, schema, database, runtime, provider, Agent, production financial changes, merge, release, or deployment. Founder approval and independent review remain required.
