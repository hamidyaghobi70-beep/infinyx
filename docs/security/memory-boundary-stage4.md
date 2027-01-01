# Memory boundary — Stage 4 controls and acceptance criteria

Status: **guarded-memory controls and opt-in reference adapters are implemented in source; production use remains unapproved.** This document describes the current source shape and does not authorize sensitive-data storage, merge, release, or deployment.

## Scope

Stage 4 adds the following without changing the base `MemoryPort` contract:

- `GuardedMemoryPort` (`src/core/guarded-memory-port.ts`): a decorator that enforces tenant/actor/module scope, policy authorization and a dedicated audit decision around memory operations.
- `InMemoryMemoryStore` (`src/core/in-memory-memory-store.ts`): a non-durable reference backing store for tests and local composition.
- `SQLiteVersionedMemoryStore` (`src/core/sqlite-memory-store.ts`): an opt-in, local, single-process SQLite implementation with atomic per-address versioned reads and compare-and-set write/delete operations.
- `MemoryAccessError` (`src/core/memory-error.ts`): a generic, non-leaking error type.

The SQLite audit adapter (`SQLiteAuditPersistence`) is a separate host-owned protected-operation audit component. It is not automatically a durable implementation of the `MemoryAuditPort` required by `GuardedMemoryPort`.

## Trust model

- `tenantId`, `actorId` and `moduleId` come from a `MemoryScope` supplied to the guard. Core v1 has **no authentication**: the composition root must derive tenant and actor scope from a trusted authenticated principal. Modules must never construct or choose their own scope.
- `CoreEngineOptions.memory` is a module-id factory. Core Engine accepts only an actual `GuardedMemoryPort` whose bound `moduleId` matches the receiving module. Raw `MemoryPort` instances are rejected before module initialization.
- The composition root remains responsible for ensuring that the factory derives tenant and actor identity from a trusted principal, never from module-supplied input.
- Memory-access audit uses a dedicated `MemoryAuditPort`, separate from the module-visible EventBus. The composition root supplies this sink; modules receive neither the sink nor its registration interface. An in-process sink is not durable.
- Module-to-module separation inside one tenant is a policy decision: the policy receives `moduleId` and `namespace` as attributes and the full `memory://` resource. Tenant prefixing alone does not enforce intra-tenant module separation.

## Request pipeline

For `read`, `write` and `delete`, in this order:

1. Validate address (and value, for `write`). Failures never reach policy or the backend.
2. Evaluate policy for `memory.<operation>` on `memory://<tenant>/<namespace>/<key>` (each segment URL-encoded). Anything other than a well-formed explicit `allow` is a deny. Policy evaluation has a deadline (`policyTimeoutMs`, default 5000 ms); timeout is a deny.
3. Submit the decision record through the dedicated `MemoryAuditPort`, separate from the public module Event Bus, and await completion within `auditTimeoutMs` (default 5000 ms). A missing sink, false acknowledgement, failed publication or timeout refuses an allowed operation before the backing-store effect.
4. Call the backing store with a tenant-prefixed address and canonical JSON string.
5. On backing-store failure, send a best-effort failure record through the dedicated audit sink within `auditTimeoutMs`, then raise `MEMORY_BACKEND_FAILED` even if the sink stalls.

## Controls

| # | Control | Status | Acceptance criteria |
|---|---|---|---|
| M1 | Tenant isolation | Implemented in guard logic | Same namespace/key in two tenants sharing one store cannot observe each other's data; caller/module input cannot choose the tenant prefix. |
| M2 | Default-deny authorization | Implemented | Default-deny, policy errors and malformed decisions refuse the operation without calling the backing store. |
| M3 | Audit before effect | Implemented for the supplied in-process `MemoryAuditPort` contract | The sink must acknowledge the decision before an allowed backing-store effect. The event does not contain the stored value. This is not, by itself, durable memory-access audit. |
| M4 | Input validation | Implemented | Address and JSON-value validation occurs before policy/backend access; namespace/key and value byte limits are enforced. Default maximum serialized value size is 64 KiB. |
| M5 | No aliasing | Implemented | Mutating caller or returned values cannot mutate the stored canonical JSON value. |
| M6 | Failure behavior | Implemented | Backend and corrupt-data errors become `MEMORY_BACKEND_FAILED`; failure-audit publication is best-effort and bounded. |
| M7 | Scope integrity | Implemented | Scope is validated and snapshotted; Core requires a `GuardedMemoryPort` bound to the receiving module. |
| M8 | Encryption at rest and in transit | **Not implemented** | SQLite memory values are plaintext JSON. No memory encryption or key envelope is supplied. |
| M9 | Key ownership and rotation | **Not implemented** | No approved key custody, rotation, recovery or loss-handling design is implemented. |
| M10 | Retention, deletion and backup | **Not implemented as an operational policy** | A storage delete operation exists, but no retention schedule, legal hold, backup/restore or verified deletion lifecycle is supplied. |
| M11 | Durable memory-access audit | **Not implemented** | The guard still depends on its separate `MemoryAuditPort`. `SQLiteAuditPersistence` persists protected-operation lifecycle events; it is not wired as the memory audit sink and is not tamper-evident. |
| M12 | Data classification | **Not implemented** | No enforceable classification labels or per-class storage rules exist. Namespace/key values may appear in policy resources and audit metadata; they must not contain secrets. |
| M13 | Memory schema envelope and migration | **Not implemented** | Per-address CAS revisions are implemented, but they are not a versioned data-schema envelope or a stored-value migration framework. |

## Known limitations

- The legacy `MemoryPort.read()` contract returns `null` for a missing entry and therefore cannot distinguish a missing entry from a stored `null`. The optional `VersionedMemoryPort.readVersioned()` contract distinguishes existence from a stored null value.
- JSON serialization does not preserve non-JSON types (for example, `Date` becomes a string and `NaN` becomes `null`); unsupported or non-serializable values are rejected by the guard.
- The guard does not rate-limit or apply per-tenant quotas; only per-value size is bounded.
- Policy and audit deadlines do not cancel the underlying operation. A timed-out policy may continue running, and a timed-out audit handler may still complete after the memory operation was refused.
- Backing-store calls have no deadline or cancellation in the guard. A backend that never settles leaves the operation pending.
- Legacy unconditional `read()` followed by `write()`/ `delete()` is not an atomic read-modify-write sequence. Callers needing lost-update protection must use `readVersioned()`, `writeIf()` and `deleteIf()` with conflict handling.
- `SQLiteVersionedMemoryStore` is local to one owning Node.js process, uses a local file and stores plaintext JSON. It is not a multi-process, multi-host, network-filesystem or distributed storage adapter.
- The separate `SQLiteAuditPersistence` adapter is also local and plaintext; it does not supply encryption, tamper resistance, retention, backup or multi-process guarantees.

## Decisions required before production use

1. Storage hosting and operating model, consistent with the project's zero-cost preference where feasible.
2. Encryption design and key custody, rotation, recovery and loss handling (M8, M9).
3. Retention, deletion, legal-hold and backup/restore rules (M10).
4. Whether memory-access audit should use a separate append-only durable store and how its integrity/access controls are independently verified (M11).
5. Stored-value schema envelope and forward migration strategy (M13).
6. Data classification and which classes may be stored at all (M12).
7. Per-tenant quotas, lifecycle limits and operational monitoring.

## Review gate

The implementation and its tests require independent review on the exact candidate SHA. No merge to `main`, release, deployment, runtime activation or sensitive-data acceptance is implied. This document does not authorize identity, agent, tool or external-provider bypasses.
