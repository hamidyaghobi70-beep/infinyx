# Stage 4 — GuardedMemoryPort and durable audit operation contract

Status: **engineering proposal only; not owner-approved and not an implementation authorization.**

This proposal freezes the contract questions that must be resolved before the PostgreSQL audit adapter can be connected to `GuardedMemoryPort`. It changes no runtime interface, schema, or behavior.

## 1. Verified current boundary

The reviewed Core Engine code currently has these properties:

- `MemoryPort` exposes `read`, `write`, and `delete`; none accepts an operation context or idempotency key.
- `GuardedMemoryPort` validates the request, evaluates policy, publishes a `MemoryAccessDecidedEvent`, and only then calls the backing store for an allowed operation.
- `MemoryAuditPort.publishDecision(event)` receives no operation ID and returns only a boolean.
- The failure event is best-effort and is published after the backing store throws. It carries no operation ID and does not distinguish a definite failure from an unknown effect.
- `PostgresMemoryAuditAdapter` has a separate operation-ID-aware API, but intentionally does not implement `MemoryAuditPort`.
- The audit prototype records `DECISION_RECORDED` as its initial outcome and can append `EFFECT_SUCCEEDED`, `EFFECT_FAILED`, or `UNRESOLVED`. Its transition validation is database-enforced by the SQL functions, not by an adapter-local helper.
- `listUnresolved` is an observational, bounded UUID-keyset scan. It is not a snapshot and must periodically restart at a null cursor.

Therefore, simply subscribing the current event bus to the adapter cannot safely bridge the contract: the event has no stable operation identity, and a boolean dispatch acknowledgement does not carry the durable record identity or unknown-commit semantics.

## 2. Terms that must remain distinct

| Term | Meaning | What it does not prove |
|---|---|---|
| Invocation ID | Identity assigned to one guarded memory invocation | That a caller retry is the same logical request |
| Idempotency key | Caller- or workflow-stable identity reused for retries of one logical request | That the memory backend itself is idempotent |
| Audit operation ID | Durable correlation key for one immutable decision record | That the memory effect occurred |
| Outcome event ID | Stable identity for one append-only lifecycle observation | That the associated effect can safely be replayed |
| Commit acknowledgement | The audit transaction committed before acknowledgement | That the following memory operation completed |

An audit retry must reuse the same audit operation ID and the same immutable decision payload. Reusing that ID with a different payload is a hard conflict. This deduplicates audit submissions only; it does not deduplicate memory writes or deletes.

## 3. Proposed API boundary

The next contract revision should be explicit and versioned rather than silently changing the existing event shape.

### 3.1 Invocation context

A guarded operation should receive an immutable context containing:

- `operationId`: UUID created once at the guarded boundary and retained across internal audit retries;
- `operationKind`: read, write, or delete;
- immutable scope and target metadata already derived by the guard;
- an optional caller idempotency key only if the owner approves exposing retry identity at the public MemoryPort boundary.

The composition root remains responsible for trusted tenant/actor/module scope. Modules must not choose their own trusted identity. If caller-provided idempotency is not introduced, every new method invocation is a new logical operation even when its payload happens to match a prior call.

### 3.2 Durable audit port

A versioned durable port should express acknowledgements and uncertainty directly. Conceptual shape:

- `recordDecision(operationId, decisionEvent)` → committed acknowledgement, conflict, or unknown/unavailable;
- `appendOutcome(operationId, eventId, outcome)` → committed acknowledgement, duplicate acknowledgement, conflict, or unknown/unavailable;
- `getOperation(operationId)` → found, not found, or unavailable;
- `listUnresolved(cursor, limit)` → bounded observations only.

A timeout or connection loss during commit is **unknown**, not a definite rejection. The caller retains the same operation ID and resolves the result with a later authoritative lookup. It must not generate a replacement ID merely because it stopped waiting.

The existing boolean `publishDecision` contract is insufficient for this durable path. Do not adapt it by swallowing errors or returning `true` before PostgreSQL commit.

## 4. Proposed lifecycle semantics

The following is the minimum semantic model to test. The precise event names and whether an additional outcome value is required remain owner/design decisions.

1. **Decision accepted:** the immutable decision row and initial audit outcome are committed. Only then may an allowed operation proceed to the backing store.
2. **Effect in progress:** this is a runtime fact, not currently represented durably. If the system needs to distinguish a process that has begun the backend call from one that has not, an explicit append-only start observation is needed. Do not infer it from `DECISION_RECORDED`.
3. **Effect succeeded:** append only after the backing store call resolves successfully.
4. **Effect failed definitively:** append only when the adapter contract can establish that the effect did not complete. A generic thrown error from a remote or partially committing backend may not establish this.
5. **Effect outcome unknown:** use when the process or connection is lost such that the effect may or may not have happened. Existing `UNRESOLVED` can represent this only if its meaning is narrowed and documented; it must never be treated as permission to retry the side effect.
6. **Terminal:** succeeded and definitively failed are terminal observations. No later terminal outcome may overwrite or contradict them. An unknown observation may be resolved only by authoritative evidence or an explicitly designed reconciliation protocol.

Proposed transition constraints:

- Initial decision record → effect succeeded, definite failure, or unresolved.
- Unresolved → a later evidence-backed terminal outcome only; never an automatic replay.
- Terminal outcome → no further terminal transition.
- Duplicate event ID with identical content → return duplicate acknowledgement.
- Duplicate event ID with different content → conflict.
- Competing terminal outcomes → exactly one accepted; the other is rejected and surfaced as an invariant violation.

A denial is a completed authorization result, not a pending memory effect. The current prototype's unresolved listing filters to allowed decisions; preserve that distinction.

## 5. Read, write, and delete require different interpretation

- **Read:** the audit record can establish that access was allowed and that the read call returned, but it must not store the returned memory value. A process crash while reading may be classified as unknown even though no persistent mutation was intended.
- **Write:** a thrown error or lost acknowledgement may occur after a backend committed. Do not automatically retry unless the memory backend supports an approved idempotency protocol for that exact operation.
- **Delete:** same ambiguity as write; automatic replay is prohibited until deletion idempotency and authorization semantics are explicitly designed.
- **Policy denial:** record the denial before returning it. It must not enter the unresolved-effect queue.

The audit store and memory store are separate transactional systems in the current architecture. No atomicity claim is valid between their commits.

## 6. Recovery and reconciliation contract

The first reconciliation worker, if separately approved, must be read-only with respect to memory:

- periodically begin a complete scan at `cursor = null`;
- walk bounded pages and persist/observe its own scan progress separately from the audit facts;
- treat `DECISION_RECORDED` and `UNRESOLVED` as candidates for investigation, not replay instructions;
- use `getOperation` against the authoritative database to resolve ambiguous audit acknowledgements;
- never call `MemoryPort.read/write/delete` to replay a pending operation;
- never manufacture `EFFECT_SUCCEEDED` or `EFFECT_FAILED` without evidence;
- surface stale unresolved records for operator review under a future, owner-approved policy.

The UUID cursor is not a stable snapshot. A newly inserted lower-sorting UUID may be missed during the current pass; a fresh scan from null is required. No scheduler, worker cadence, alert threshold, or retention rule is selected by this proposal.

## 7. Acceptance tests before runtime wiring

1. One invocation creates one operation ID before its first audit submission.
2. An audit retry reuses the same operation ID and immutable payload.
3. Same ID/same payload is idempotent; same ID/different payload conflicts.
4. Allowed memory access does not reach the backing store until the durable decision commit is acknowledged.
5. Denied access is durably recorded and never reaches the backing store.
6. Commit timeout followed by late commit is discoverable with the same ID.
7. Database unavailability is not converted to not-found.
8. Backend success is followed by a durable success outcome; if that append is ambiguous, the operation remains unresolved.
9. A backend error is not automatically classified as definite failure when the backend cannot prove non-commit.
10. Process termination before the backend call, during the call, after effect completion, and before outcome acknowledgement produces correctly distinguished observations.
11. Duplicate outcome events are idempotent; competing terminal outcomes cannot both commit.
12. Reconciliation performs no memory side effects and never replays a write/delete.
13. Denied operations do not enter the unresolved-effect scan.
14. All tests use isolated PostgreSQL and synthetic fixtures only.

## 8. Owner decisions required before implementation

These decisions are intentionally left open:

1. **Retry identity:** should the public memory API accept a caller/workflow idempotency key, or should each method invocation be a new logical operation with only internal audit retries deduplicated?
2. **Outcome vocabulary:** retain `UNRESOLVED` with a precise unknown-effect meaning, or add a separate `EFFECT_OUTCOME_UNKNOWN` and/or `EFFECT_STARTED` observation?
3. **Read lifecycle:** should successful reads append a terminal outcome, or is a committed access decision sufficient for the first local scope?
4. **Definitive failure:** which MemoryPort implementations can guarantee that a thrown write/delete error means no effect committed?
5. **Reconciliation authority:** should the first worker only report stale records, or may it append evidence-backed terminal observations? It must not replay memory effects under either option.
6. **Scope of runtime change:** approve a versioned audit interface and guarded-port contract change as a separate implementation slice, after these choices are recorded.

No owner decision is inferred from this proposal. It does not approve schema changes, runtime wiring, worker activation, production credentials, hosted services, merge, release, or deployment.

## 9. Explicit non-authorization

This document is design work only. It does not change `MemoryAuditPort`, `GuardedMemoryPort`, `MemoryPort`, PostgreSQL schema, migrations, runtime configuration, dependencies, or application behavior. It does not authorize memory-effect replay, production use, merge, release, or deployment.
