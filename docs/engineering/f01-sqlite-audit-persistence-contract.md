# F-01 — SQLite Audit Persistence Contract

**Status: FOUNDER-SELECTED DESIGN; ISOLATED ADAPTER IMPLEMENTED AS CANDIDATE — NOT APPROVED**  
**Decision owner:** Founder  
**Scope:** Private Alpha, trusted in-process handlers and policy delegates  
**Basis:** Founder selected file-backed SQLite for F-01 on 2026-12-04.  
**Branch:** `remediation/core-release-hold-findings`  
**Design baseline:** `f5df9c9dc113a3c452ba8e1c4dd94a801eab9a63`

This document records the Founder-selected design and acceptance plan. The isolated Audit port and SQLite adapter are implemented on the remediation branch, but are not wired into Runtime and are not independently approved. This does not close F-01 or authorize Merge, Release, deployment, Runtime activation, or Production use.

## 1. Existing implementation facts

The historical design baseline contained `SQLiteVersionedMemoryStore` using Node's `node:sqlite`, synchronous SQLite transactions, `synchronous=FULL`, and exclusive locking. Its contract is a local, single-owning-process Memory adapter. It stores JSON in plaintext and is not wired into the server composition root.

The existing adapter is **not** an Audit Persistence implementation:
- it exposes Memory read/write/CAS semantics, not an append-only Audit API;
- it does not define Audit event identity, commit receipts, retention, access, or reconciliation;
- it must not be treated as proof that lifecycle events are durable.

The existing protected-operation lifecycle publication remains asynchronous and best-effort; a rejected publication is swallowed. The new isolated adapter does not replace or intercept that Runtime path and therefore cannot yet satisfy end-to-end F-01.

## 2. Proposed storage boundary

The implemented isolated boundary consists of a dedicated `AuditPersistencePort` and a separate SQLite implementation. Keep Audit records separate from Memory records and their lifecycle/API. For the Private Alpha single-process profile, use a dedicated local SQLite file (proposed default name: `audit.sqlite`) and one owning writer connection. Do not share the existing Memory adapter's connection or assume multi-process access.

The storage path, ownership, permissions, backup location, and startup failure behavior must be explicit configuration. The file must reside on a supported local persistent filesystem, not an ephemeral container layer, network filesystem, or shared multi-host volume. A missing/unwritable path or failed database open is a startup/storage failure; there is no in-memory fallback.

### 2.1 Port shape (conceptual)

- `append(event): Promise<AuditAppendReceipt>`
- `readByEventId(eventId): Promise<AuditRecord | null>` (restricted reconciliation/diagnostic access; not exposed to handlers)
- `close(): Promise<void>`

There is deliberately no runtime update/delete method. The port is not a general-purpose event bus and does not expose raw database handles.

### 2.2 Record envelope

Each persisted record contains only the minimum fields needed to reconstruct the protected-operation lifecycle:

- `eventId`: caller-generated stable unique identifier for this event;
- `schemaVersion`: integer schema version;
- `eventType`: allowlisted value such as `protected-operation.intent`, `protected-operation.outcome`, or `protected-operation.cancellation`;
- `operationId` and `operationDefinitionId`: correlation and registered-definition identifiers;
- `occurredAt`: event time in UTC;
- `recordedAt`: store-assigned UTC timestamp;
- `payload`: bounded, JSON-serializable metadata. **Current implementation accepts no optional payload keys** until a per-event allowlist and data classification are explicitly reviewed; the event envelope remains the only accepted record content.

Do not persist credentials, tokens, cookies, secrets, raw request bodies, arbitrary handler inputs/outputs, or unbounded exception objects. The current allowlist is intentionally empty: no payload key, including actor identifiers, action names, result messages, or error messages, is accepted. A future non-empty per-event allowlist requires explicit data classification and review before implementation.

### 2.3 SQLite table (implemented candidate schema)

A dedicated `audit_events` table should include:
- `sequence INTEGER PRIMARY KEY AUTOINCREMENT`;
- `event_id TEXT NOT NULL UNIQUE`;
- `schema_version INTEGER NOT NULL`;
- `event_type TEXT NOT NULL`;
- `operation_id TEXT NOT NULL`;
- `operation_definition_id TEXT NOT NULL`;
- `occurred_at TEXT NOT NULL`;
- `recorded_at TEXT NOT NULL`;
- `payload_json TEXT NOT NULL`.

The adapter API is append-only and exposes no update/delete methods. Runtime integration has not been performed. The database file itself is not tamper-proof against privileged local access. Any retention/deletion process is a separate, explicitly authorized maintenance capability and must be specified before Alpha data is accumulated. Do not claim tamper-proof storage: a local SQLite file is not protected against a privileged host/process owner.

## 3. Commit and acknowledgement contract

1. Validate the event envelope, allowlisted type, field bounds, and JSON serialization before opening the transaction. The current optional payload-key allowlist is empty, so only an empty payload is accepted.
2. Start a SQLite write transaction (`BEGIN IMMEDIATE`).
3. Insert exactly one row using the stable `eventId`.
4. Commit the transaction.
5. Return an `AuditAppendReceipt` only after SQLite reports successful commit. The receipt includes `eventId`, `sequence`, and `committedAt`.

A successful receipt means the transaction committed according to the configured SQLite durability settings on the supported local filesystem. It does not mean replication, backup completion, protection from host compromise, or absolute survival of every hardware failure.

### 3.1 Idempotency and uncertain commit

- Repeating an append with an existing `eventId` and byte-for-byte equivalent normalized record must return an explicit `already_committed` receipt after verifying the stored record.
- Reusing an `eventId` with different content is a hard integrity error; never overwrite the existing row.
- If the connection or `COMMIT` result is ambiguous, do not report success and do not blindly create a new event ID. Mark the append outcome `UNKNOWN`, reopen/reconcile by the same event ID when the database is safely available, and return a confirmed receipt only after the record is found and verified.
- A storage failure must never be converted into a successful in-memory acknowledgement.

## 4. Protected-operation integration semantics

Audit writes for security-relevant lifecycle transitions must be awaited directly through the Audit port; they must not rely on fire-and-forget EventBus delivery.

- **Intent:** persist and confirm the intent event before invoking the protected handler. If this append fails or remains unknown, do not start the handler.
- **Outcome:** persist and confirm the terminal outcome before returning a successful protected-operation result to the caller.
- **Cancellation/cleanup:** persist the cancellation and terminal cleanup facts with the same stable identity/retry rules. An unresolved cleanup or audit append remains explicitly unresolved; it is not silently discarded.
- **Post-side-effect audit failure:** a handler may already have performed an external side effect before outcome persistence fails. Return a distinct `AUDIT_PERSISTENCE_UNRESOLVED` result/error carrying the existing `operationId`; do not automatically rerun the handler. Reconciliation must determine whether the outcome event committed before any retry is considered.
- **Fail-closed behavior:** while Audit storage is unavailable, reject admission of new protected operations. Existing in-flight operations must retain their operation IDs and expose unresolved audit state; do not claim that a failed outcome write undid their side effects.

The exact public error-code mapping and caller-facing result shape must be aligned with the existing Core error precedence contract before any Runtime integration. Runtime integration remains separately unauthorized.

## 5. Ordering and concurrency

For the initial Private Alpha profile:
- one Runtime process owns the Audit database writer;
- SQLite sequence numbers provide persisted insertion order;
- timestamps are descriptive metadata, not the ordering authority;
- event IDs are generated before append and retained across retries;
- concurrent append attempts are serialized by SQLite transactions;
- a second Runtime process opening the same Audit file is unsupported and must fail closed, not fall back to another writer.

Do not extend this design to multi-process, multi-host, or distributed operation without a new architecture and operational review.

## 6. Failure handling

The implementation must distinguish at least:
- validation/serialization failure (no transaction started);
- database unavailable/open failure;
- lock/busy timeout;
- insert/constraint failure;
- confirmed rollback;
- commit confirmed;
- commit outcome unknown;
- idempotent duplicate with matching content;
- event ID collision with different content;
- read/reconciliation failure;
- close/shutdown failure.

Never swallow an Audit persistence failure. Preserve the primary operation error and the Audit failure separately when both occur. Do not log sensitive event payloads or secrets while reporting failures.

## 7. Operational requirements before acceptance

The Private Alpha operator profile must specify:
- absolute Audit file path and owning OS identity;
- local persistent filesystem and free-space monitoring;
- file and parent-directory permissions;
- backup schedule, backup consistency method, restore test, and recovery owner;
- retention duration and authorized deletion procedure;
- disk-full and storage-unavailable response;
- startup behavior when the Audit file cannot be opened;
- supported Node.js version and SQLite runtime compatibility;
- data classification and authorized access to Audit reads.

No retention, backup, access-control, or recovery guarantee is implied until it is explicitly implemented and tested.

## 8. Acceptance test matrix

| ID | Scenario | Required result |
|---|---|---|
| A01 | Append valid intent | One row; receipt returned only after commit |
| A02 | Close and reopen process | Committed event remains readable with same ID and sequence |
| A03 | Same event ID, same normalized content | Idempotent already-committed receipt; no second row |
| A04 | Same event ID, different content | Integrity error; original row unchanged |
| A05 | Inject insert failure | No receipt; transaction rolled back; prior rows unchanged |
| A06 | Inject commit/connection uncertainty | No success receipt; result marked UNKNOWN until read-back reconciliation |
| A07 | Disk full / write failure | No in-memory fallback; new protected-operation admission fails closed |
| A08 | Competing process opens file | Explicit unavailable/locked result; no second writer |
| A09 | Concurrent unique event appends | No lost or duplicate rows; sequence values unique and ordered |
| A10 | Intent append fails | Handler invocation count remains zero |
| A11 | Outcome append fails after handler side effect | Distinct unresolved result; same operation ID; no automatic handler replay |
| A12 | Cancellation/cleanup append fails | Unresolved state retained and surfaced; failure not swallowed |
| A13 | Invalid/oversized payload or secret field | Rejected before persistence; sensitive values absent from logs |
| A14 | Restart/reconciliation after uncertain append | Same event ID resolves to committed or absent; no blind duplicate |
| A15 | Backup and restore | Restored database passes integrity check and expected record-count/content checks |
| A16 | Retention procedure | Only authorized maintenance path deletes eligible records; runtime port cannot mutate history |
| A17 | Runtime starts without writable Audit storage | Startup fails closed; no memory-only audit mode |
| A18 | Supported Node runtime matrix | Build and all SQLite tests pass on the declared Private Alpha Node version |

Tests A06, A07, A15, and A16 require deliberate fault-injection/operational fixtures; a unit test alone is insufficient. Test evidence must record exact commit SHA, Node version, SQLite version, test command, and result.

## 9. Implementation and remaining sequence

1. Review and approve this contract and the operator profile.
2. Finalize error/result semantics and event field allowlist.
3. [IMPLEMENTED ON THE REMEDIATION BRANCH] Implement the Audit port and dedicated SQLite schema/writer in isolation; current evidence and remaining gaps are tracked in the release readiness gate.
4. Add deterministic unit, integration, restart, concurrency, and fault-injection tests.
5. Wire the port into Core composition only under a separately explicit implementation authorization.
6. Run CI on the exact candidate SHA and obtain independent audit of that SHA.
7. Keep F-01 open until every acceptance criterion has evidence and the independent auditor verifies it.

## 10. Explicit non-goals and governance

- No PostgreSQL selection or dependency.
- No new third-party dependency is proposed; compatibility of built-in `node:sqlite` must still be verified against the pinned runtime.
- No claim of tamper-proof audit, encryption at rest, distributed durability, multi-process support, or production readiness.
- This document does not itself change code, dependencies, Runtime wiring, or environment configuration. The separately implemented adapter and tests remain isolated from Runtime.
- PR #17 remains OPEN / DRAFT / HOLD and untouched.
- This draft does not close F-01 and does not authorize implementation, Merge, Release, tag, publication, deployment, Runtime activation, or Production use.
