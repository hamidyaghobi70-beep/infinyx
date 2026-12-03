# Audit Persistence Contract v1

Status: PROPOSED — architecture contract only; not an implementation or compliance claim.

Related requirement: ENG-002 criterion 02.
Scope: durable host-side recording of protected-operation admission intent and terminal outcome.
Non-goal: changing ENG-002 §7. The single absolute monotonic drain deadline for Handler, Policy, and Delegate remains unchanged; Module Cleanup remains outside it.

## 1. Trust boundary

The persistence adapter is host-owned. Modules and module-facing EventBus consumers MUST NOT receive the storage handle, transaction handle, credentials, or unrestricted audit query access. The Core Engine emits typed lifecycle records to a narrow host-side port. Storage credentials and retention controls remain outside module control.

## 2. Record model

Each record MUST contain:
- schemaVersion;
- eventId (unique and stable for retries);
- operationId and operationDefinitionId;
- eventKind: ADMISSION_INTENT, CANCELLATION, or TERMINAL_OUTCOME;
- monotonic sequence within an operation, plus an observed wall-clock timestamp for correlation;
- outcome/cancellation code from a bounded allowlist where applicable;
- runtime scope and a non-secret correlation identifier.

Records MUST NOT contain input payloads, secrets, credentials, arbitrary error messages, stack traces, or unbounded caller-controlled metadata. Schema evolution MUST be versioned and backward-compatible or explicitly migrated.

## 3. Durability and ordering guarantees

1. An ADMISSION_INTENT is acknowledged only after the configured durability boundary has been met.
2. A terminal outcome is appended independently and correlated by operationId.
3. Retries MUST be idempotent by eventId; duplicate delivery MUST NOT create duplicate logical events.
4. Per-operation ordering MUST be preserved or represented by explicit sequence numbers so consumers can detect gaps.
5. The adapter MUST document its durability class (for example, local fsync-backed, transactional database commit, or remote acknowledged commit). "Written to an in-memory queue" is not durable acknowledgement.
6. A crash between intent and outcome MUST leave a detectable incomplete operation, not silently fabricate success or failure.

## 4. Failure semantics

The implementation MUST define, test, and document whether inability to persist intent fails closed before protected work starts. It MUST NOT silently downgrade durable mode to in-memory mode.

If outcome persistence fails after work has started, the engine MUST surface a distinct audit-persistence failure signal and preserve enough correlation data for reconciliation. It MUST NOT rewrite the operation's actual execution result as a successful audit write.

## 5. Reconciliation

A host-owned reconciler MUST identify intents without terminal outcomes, duplicate eventIds, sequence gaps, and malformed records. Reconciliation MUST be idempotent and MUST distinguish "unknown outcome" from success, failure, cancellation, or timeout. Any synthesized reconciliation record must identify itself as a reconciliation observation, not as an original runtime outcome.

## 6. Retention and access

Retention, deletion, export, encryption-at-rest, key rotation, backup, and access audit are deployment responsibilities that MUST be explicitly configured and documented. Read access MUST be host-authorized, scope-bound, least-privilege, and read-only. This contract does not grant modules audit access.

## 7. Required adapter surface

The implementation should expose only narrow operations equivalent to:
- appendIntent(record) -> durable acknowledgement;
- appendOutcome(record) -> durable acknowledgement;
- readIncompleteOperations(scope, cursor) -> bounded page;
- appendReconciliation(record) -> durable acknowledgement.

The exact language-level API is implementation-defined. No general-purpose database or filesystem handle may cross the boundary.

## 8. Required verification

Conformance tests MUST cover:
- crash/restart after intent but before outcome;
- persistence failure before admission and proof that protected work did not start;
- outcome-write failure and visible unresolved state;
- duplicate/retried event delivery;
- ordering and sequence-gap detection;
- corrupted, unknown-version, and malformed records;
- scope isolation and denied module access;
- reconciliation idempotency;
- redaction of payloads, secrets, messages, and stacks.

## 9. Acceptance criteria

Criterion 02 may be marked PASS only when a concrete durable adapter, deployment durability configuration, failure semantics, reconciliation behavior, and the complete tests above are implemented and independently reviewed on an exact commit SHA.

Until then: NOT PROVEN. This document alone does not close criterion 02.
