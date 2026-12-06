# RINOVYX — Identity Lifecycle and Session Revocation Remediation Design

- Document ID: RINOVYX-SEC-IDENTITY-001
- Revision: R0.1
- Status: TECHNICAL DESIGN — NOT IMPLEMENTED
- Evidence baseline: repository review at a822257c4fd3bc3f119e199c0e299d393fc8fa1c
- Execution: NOT AUTHORIZED

## 1. Finding

The reviewed identity lifecycle schema records external identity status and events, while account lifecycle transitions have an outbox path. The reviewed implementation did not show an equivalent transactional outbox path for external identity lifecycle transitions, nor a worker that processes such lifecycle events. Session validation checks account state and selected pending outboxes, but the reviewed path did not establish complete lifecycle-event invalidation.

Consequently, an identity lifecycle transition followed by reactivation may not reliably invalidate sessions created before the transition. This is a critical design gap requiring implementation and race-condition tests; this document does not claim a confirmed production exploit.

## 2. Required security invariant

A session established before any security-boundary transition must never become valid again merely because the account or external identity is later reactivated.

Security-boundary transitions include suspension, revocation, disablement, recovery/reactivation and identity link/unlink changes where policy requires session invalidation.

## 3. Proposed architecture

1. Persist lifecycle state change and revocation event in the same database transaction.
2. Maintain a per-user security generation/epoch, incremented atomically on every session-invalidating transition.
3. Session creation records the current generation while serializing against lifecycle changes.
4. Session authentication and touch compare the stored session generation with the current user generation and fail closed on mismatch or pending mandatory revocation.
5. A narrowly privileged worker processes durable outbox events idempotently and physically revokes affected sessions.
6. Provider-side revocation is best effort and must not delay local session invalidation.
7. Reactivation creates a new security generation; it never revives old sessions.
8. Expose backlog age, attempts and terminal failures for operational monitoring.

## 4. Transaction and lock-order requirements

The implementation must define one canonical per-user lock order for:
- lifecycle transition;
- session creation;
- outbox insertion and completion;
- session revocation.

The design must avoid a worker locking an outbox row and then a user/session row while login locks the user and then waits on the outbox. A user-first serialization strategy is a candidate, but must be validated against actual schema, foreign keys and query plans before implementation.

## 5. Outbox semantics

- Event creation is atomic with the lifecycle transition.
- Events have stable IDs and idempotency semantics.
- Successful completion is distinct from attempt counting.
- Retryable failures use bounded backoff.
- Permanent failures remain visible and block false success reporting.
- Worker permissions are limited to selecting eligible events and invoking approved completion operations.
- The application runtime must not be able to mark arbitrary events complete.

## 6. Required tests

- Identity active → revoked → active; pre-transition sessions remain invalid.
- Account active → suspended → recovered; pre-transition sessions remain invalid.
- Session creation racing with lifecycle transition.
- Worker completion racing with login and session touch.
- Duplicate event delivery and retry.
- Worker outage and backlog recovery.
- Database transaction rollback after state change but before outbox insertion.
- Cross-user isolation and least-privilege worker role.
- Fail-closed behavior when generation/outbox state cannot be read.

## 7. Dependencies and unresolved work

Before implementation, verify actual user/account table names, foreign keys, identity lifecycle transitions, session schema, all session-creation paths, provider-link flows and existing outbox functions. Decide whether a new unified lifecycle outbox or a carefully scoped extension is appropriate. Confirm generation storage and migration numbering.

No migration, worker, code change or production operation is authorized by this design.
