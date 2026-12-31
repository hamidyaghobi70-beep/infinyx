# SQLite Versioned Memory — Operational Boundaries

Status: **implementation and verification note for the opt-in reference adapter; not a production approval.**

## Supported operating model

The implementation is `SQLiteVersionedMemoryStore` in `src/core/sqlite-memory-store.ts`: a local-file adapter for one owning Node.js process and one open SQLite connection per resolved database path.

- The adapter rejects a second open of the same resolved path inside the same process.
- It configures SQLite with `journal_mode=DELETE`, `synchronous=FULL`, `locking_mode=EXCLUSIVE`, and a 5-second busy timeout.
- The exclusive lock is intended to prevent another process/connection from concurrently using the database while the owner connection is active. A competing opener may receive SQLite `BUSY` or `LOCKED`; callers must treat that as unavailable storage, not as permission to fall back to another writer.
- The lock is released when the owning adapter connection is closed or its process exits. A later process can reopen the file and read persisted values and per-address revisions.
- This is not a multi-process, multi-host, network-filesystem, or distributed storage contract. Do not share the database file between independent runtime instances.

The busy timeout is a bounded wait, not a guarantee that every lock conflict will wait exactly five seconds. Some initialization operations can fail before the timeout is configured. The caller must handle a failed open as a storage-unavailable condition.

## Transaction and failure behavior

Versioned writes/deletes and legacy mutations use `BEGIN IMMEDIATE`, perform the compare/mutation within that transaction, then commit. If work inside the transaction throws, the adapter attempts `ROLLBACK` and rethrows the original error.

The SQLite adapter tests include an injected trigger failure during an update. The test verifies that the previous value and version remain intact after the failed mutation, and that a subsequent valid CAS operation can still commit.

This test covers a deterministic statement failure and rollback path. It does **not** simulate power loss, filesystem corruption, disk-full conditions, or a failure where the outcome of `COMMIT` itself is ambiguous. Those cases require platform-appropriate fault-injection or recovery testing before production use. If a caller cannot determine whether a commit took effect, it must not blindly repeat a non-idempotent higher-level operation; the memory adapter does not provide a separate commit-outcome lookup protocol.

## Restart and process-lock verification

The test suite in `test/core/sqlite-memory-store.test.ts` includes:

- reopening the database from a separate Node.js process and verifying both value and revision;
- attempting to open the same database from a second process while the owner process still holds it, and checking for SQLite `BUSY`/`LOCKED`;
- reopening in the owning process after `close()`;
- rejecting a duplicate connection to the same resolved path within one process;
- compare-and-set conflict and tombstone/version behavior.

The CI workflow builds the TypeScript source before running the unit/API test suite. The separate-process tests import the resulting `dist/core/sqlite-memory-store.js` build output.

## Remaining limitations and gates

- Values are JSON encoded and are not encrypted at rest.
- No key custody, retention/deletion policy, memory-specific durable audit sink, backup/restore procedure, data classification, or production security approval is provided here.
- The adapter is opt-in and is not automatically wired into the generic Core Engine or server Runtime.
- Legacy `read()` followed by `write()` remains a non-atomic read-modify-write sequence. Callers needing lost-update protection must use versioned reads and CAS with conflict handling.
- Node's built-in `node:sqlite` remains a runtime compatibility consideration for the supported Node 22 line.
- Passing these tests does not establish production readiness or authorize Runtime activation, Merge, Release, or Deploy.
