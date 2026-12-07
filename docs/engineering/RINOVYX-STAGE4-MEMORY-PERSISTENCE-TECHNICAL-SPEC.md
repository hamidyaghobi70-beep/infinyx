# RINOVYX — Stage 4 Memory Persistence Technical Specification

- **Document ID:** `RINOVYX-SPEC-STAGE4-TECH-001`
- **Version:** 1.0
- **Status:** TECHNICAL PROPOSAL — IMPLEMENTATION NOT AUTHORIZED
- **Design baseline:** `integration/infinyx-core-runtime-v1` at `c7e029b0916ec178ec636fb0efcb8ff5720bc327`
- **Source files reviewed:** `src/core/contracts.ts`, `src/core/guarded-memory-port.ts`, `src/core/sqlite-memory-store.ts`, `docs/security/memory-boundary-stage4.md`
- **Founder policy decisions:** WP1/WP2 package approved 2026-12-07
- **Implementation authorization:** NOT GRANTED

## 1. Purpose and non-goals

This document translates the approved Stage 4 policy defaults into a provider-neutral, testable technical specification. It is intended to close the technical design gap before a separate implementation authorization is considered.

It does not authorize source edits, dependency changes, key generation, database creation, migrations, runtime composition changes, customer-data ingestion, Agent/Tool/Provider activation, merge, release, or deployment.

The initial record allowlist is empty. Therefore, a compliant first implementation must reject all application record writes until an individual record type and schema are explicitly approved. This specification does not create an initial record type.

## 2. Exact baseline contracts

The reviewed source establishes these constraints:

1. `MemoryPort` exposes `read`, `write`, and `delete`; its signatures must not change.
2. `VersionedMemoryPort` is an opt-in extension with atomic `readVersioned`, `writeIf`, and `deleteIf`. CAS revisions are non-negative safe integers, monotonically increasing, and retained after deletion.
3. `GuardedMemoryPort` sends serialized JSON strings to its backing `MemoryPort`, validates the UTF-8 serialized value against a default 64 KiB limit, applies policy and audit checks, and tenant-prefixes the namespace.
4. The SQLite implementation JSON-serializes the value it receives, so the encryption layer must preserve the guard's serialized-string contract and must not bypass the guard.
5. The SQLite adapter currently stores plaintext JSON and owns the atomic CAS transaction. The encryption layer must wrap it and delegate each versioned operation as one atomic call; it must not emulate CAS using separate reads and writes.
6. `MemoryPort.read` maps stored JSON null to null, which is indistinguishable from missing by contract. `VersionedMemoryPort.readVersioned` is the authoritative interface where stored null must remain distinguishable from a missing record.
7. The guard's audit sink is separate from the module Event Bus. Durable F-01 Audit remains a separate store and is not folded into Memory.

No change to the public `MemoryPort` or `VersionedMemoryPort` contract is proposed.

## 3. Required adapter composition

Proposed internal composition:

```text
Module
  -> GuardedMemoryPort
       -> EncryptedVersionedMemoryStore
            -> SQLiteVersionedMemoryStore
                 -> dedicated local SQLite file
```

- Modules receive only the guarded capability.
- The encrypted decorator accepts and returns the serialized JSON string expected by GuardedMemoryPort.
- The decorator implements the complete `VersionedMemoryPort` contract and delegates atomic CAS calls to SQLite exactly once per operation.
- SQLite remains responsible for atomic revision comparison and mutation. Encryption must not split or reorder a CAS transaction.
- No raw SQLite handle, key-provider capability, or unguarded store is exposed to modules.
- The composition root remains responsible for constructing trusted scope; Core v1 itself does not authenticate principals.

## 4. Record admission and WP1 envelope

Before encryption, the decorator must parse and validate the guard-supplied serialized JSON string against a named record-type schema.

Required logical envelope fields:
- `format`
- `schemaVersion`
- `recordType`
- `classification`
- `createdAt`
- `updatedAt`
- `expiresAt`
- `payload`

Admission rules:
- Initial allowlist is empty: reject every write by default.
- Unknown record type or classification: reject.
- Missing, malformed, or expired timestamps: reject.
- Expiry is mandatory; default TTL is 7 days and maximum TTL is 30 days.
- No implicit refresh-on-read. Renewal requires an explicit per-type rule.
- The schema version is independent from SQLite CAS revision and encryption-envelope version.
- Prohibited data categories remain rejected as recorded in the approved WP1 policy.
- Namespace/key values remain opaque, bounded, and non-identifying; do not put names, emails, phone numbers, customer IDs, or secrets in them.

No allowlist entry may be inferred from a module name, test fixture, or implementation convenience. Each future record type requires explicit approval and a schema containing exact fields, purpose, owner, classification, tenant scope, size/depth limits, expiry, deletion, and rejection tests.

## 5. Serialization and size limits

Existing accepted input ceiling: 64 KiB of UTF-8 bytes after `JSON.stringify` in GuardedMemoryPort. Preserve this as the maximum serialized application payload unless a separate Founder decision changes it.

Proposed additional bounded validation (technical values pending focused review):
- Maximum JSON nesting depth: 16.
- Maximum object properties per object: 256.
- Maximum array elements per array: 1,024.
- Reject cycles, non-JSON values, invalid Unicode, accessors that throw during serialization, and non-finite numeric values if they survive or alter serialization unexpectedly.
- Encrypted row envelope maximum: 96 KiB, including metadata and base64 expansion. This is a proposed storage bound and must be verified against the exact envelope encoding before implementation.
- Reject oversized values before opening a write transaction.

The guard currently uses `JSON.stringify`; a future implementation must not silently claim full RFC canonical JSON. It must either preserve the exact serialized bytes supplied by the guard or introduce a separately reviewed canonicalization contract. Do not parse and re-stringify merely to normalize property order.

## 6. Encryption envelope

Proposed baseline: Node built-in `node:crypto`, AES-256-GCM, with:
- 32-byte encryption key;
- 12-byte cryptographically random nonce per encryption under a given key;
- 16-byte authentication tag;
- non-secret key identifier;
- base64url or another single explicitly specified encoding for nonce, ciphertext, and tag;
- strict format and envelope-version discriminator.

Authenticated additional data (AAD) must bind the encrypted bytes to immutable record context, including envelope format/version and the exact opaque address (tenant-prefixed namespace and key). If logical record metadata is stored outside ciphertext for expiry/indexing, the exact metadata bytes must also be authenticated as AAD. Mutable CAS revision must not be included in AAD if that would require re-encryption for a revision-only change.

No plaintext payload or sensitive identifier may be copied into unencrypted SQLite columns. The key identifier is metadata, not key material. Encryption must occur before the SQLite adapter receives the value.

The algorithm and encoding must be confirmed against Node.js 22.13.0 exact-floor CI and cryptographic test vectors before implementation.

## 7. Key-provider boundary

Proposed internal capability (names illustrative, not public API):

- `getActiveKey()` returns an immutable key identifier and 32-byte key material for new writes.
- `getKey(keyId)` returns key material for an existing envelope or a typed unavailable result.
- The provider is injected by the trusted composition root and is not reachable by modules.
- Key bytes are not persisted, logged, included in errors, or exposed through diagnostics.
- The provider must not silently generate a replacement key when a configured key is missing.
- Unknown key ID, invalid key length, unavailable provider, or key loss fails closed.
- Rotation supports reading old key IDs during a controlled transition and writing only with the active key. Old keys are retired only after re-encryption, backup, and restore evidence passes.

The specific host secret facility and named recovery custodian remain operational assignments, not selected by this document.

## 8. Read/write/CAS and error semantics

### Write
1. Validate input and WP1 envelope; reject because the initial allowlist is empty.
2. Resolve active key and create a fresh nonce.
3. Encrypt exact validated serialized bytes with bound AAD.
4. Delegate one write/writeIf operation to SQLite.
5. Return success only after the underlying commit resolves successfully.

### Read
1. Delegate one read/readVersioned operation.
2. Preserve missing/tombstone state and CAS revision exactly.
3. Validate encrypted envelope structure and key ID.
4. Authenticate and decrypt before parsing the logical envelope.
5. Validate record type/schema/classification and enforce expiry before returning the original serialized JSON string to GuardedMemoryPort.
6. Authentication failure, expiry, malformed data, unknown schema, or missing key must never be converted to not-found or null.

### Delete
- Delegate one delete/deleteIf operation to SQLite.
- Preserve atomic CAS semantics and tombstone revisions.
- Do not physically purge a tombstone until stale-writer risk is bounded by the concurrency/worker model.

### Failure
- Fail closed on DB unavailable, lock timeout, disk full, I/O error, corruption, malformed envelope, wrong/missing key, failed authentication, expired record, unknown record type, and schema/migration failure.
- Preserve the existing generic guarded error boundary; do not expose payload, key, ciphertext, nonce, tag, or filesystem internals to callers.
- Emit only bounded error categories and non-sensitive operational counters.
- If COMMIT outcome is ambiguous, do not claim success and do not automatically retry a non-idempotent mutation. Surface an unresolved persistence outcome for reconciliation.
- No fallback to InMemoryMemoryStore, `:memory:`, plaintext, or a newly generated key.

## 9. Backup and restore

- Use a SQLite-consistent backup mechanism; do not copy an open database file without accounting for journal state.
- Encrypt backups and store them outside the live database directory and access boundary.
- Keep seven daily recovery points.
- Recovery copies must age out expired/deleted records according to the approved purge schedule. A restore must re-enforce record expiry before serving data.
- Keep required key IDs recoverable through the separately protected recovery process.
- Restore to an isolated path first; verify SQLite integrity, schema version, key availability, authenticated decryption, record expiry, and CAS/tombstone invariants before promotion.
- RPO 24 hours and RTO 4 hours are planning targets only; they remain unverified until measured on the intended host profile.
- Backup deletion must be evidenced; deleting a live row alone is not proof that retained backups no longer contain it.

## 10. Filesystem and process controls

- Dedicated service-owned local directory; no network filesystem or multi-process writer support.
- Restrictive permissions for directory, DB, journal, temporary, backup, and restored files.
- One owning process; verify path canonicalization and reject overlap with F-01 Audit storage.
- Monitor available space without exposing sensitive paths to untrusted callers.
- Startup fails if ownership/permissions/path assumptions are violated.
- Shutdown closes the SQLite handle and releases exclusive locking.
- Concrete service identity, owner/group, directory path, and host secret provider must be named before implementation acceptance.

## 11. Migration controls

- Schema migrations are ordered, deterministic, explicit, and never run during ordinary reads.
- Before migration, create and verify a SQLite-consistent encrypted backup and confirm all required key IDs.
- Enter exclusive maintenance mode and stop writes.
- Validate source envelope, transform, validate destination envelope, and reconcile counts.
- Failed migration leaves the original database recoverable and does not mark the new version active.
- CAS revisions/tombstones remain monotonic and are not reset by schema migration.
- Migration must be tested for interruption, disk full, corruption, unknown versions, and key rotation interaction.

## 12. Verification matrix required before acceptance

| Area | Required evidence |
|---|---|
| Contract compatibility | No public port signature changes; legacy and versioned semantics preserved |
| Admission | Empty allowlist denies all writes; unknown type/classification rejected |
| Tenant boundary | Cross-tenant reads/writes denied; address-bound AAD prevents ciphertext swapping |
| Encryption | No plaintext payload in DB; wrong key/tampered ciphertext/tag/AAD fails closed |
| Nonces | CSPRNG nonce generation and uniqueness strategy verified; no nonce reuse under one key |
| Size/schema | 64 KiB input ceiling, nesting/property/array bounds, 96 KiB envelope proposal tested |
| CAS | Atomic writeIf/deleteIf conflicts and tombstones preserved through encryption decorator |
| Null/missing | Versioned read distinguishes stored JSON null from missing; legacy read behavior unchanged |
| Expiry | Expired values never returned; no refresh-on-read; restore enforces expiry |
| Key lifecycle | Missing key, key rotation, recovery, and old-key retirement tested |
| Backup/restore | Seven-point policy, encrypted backup, isolated restore, integrity and expiry checks |
| Filesystem | Ownership, permissions, journal/temp/backup protection, exclusive process ownership |
| Failure | Disk full, I/O, lock, corruption, ambiguous commit, restart, and no volatile fallback |
| Runtime | Exact Node.js 22.13.0 test plus maintained Node 22 line |
| Separation | Memory files, keys, backups, and lifecycle do not overlap F-01 Audit |

## 13. Open technical decisions

The following are proposed engineering limits, not Founder-approved policy values:
1. JSON depth 16, object properties 256, array elements 1,024.
2. Encrypted row envelope maximum 96 KiB.
3. Exact AAD byte encoding and encrypted envelope serialization.
4. Exact key-provider interface and typed failure model.
5. Exact SQLite backup API/procedure supported by Node.js 22.13.0.
6. Whether operational expiry cleanup is synchronous on read/write plus a bounded maintenance sweep.
7. Migration recovery state and ambiguous-COMMIT reconciliation procedure.

The initial record allowlist remains empty until a specific record type is separately approved.

## 14. Governance

This specification is a technical proposal based on read-only source evidence. It does not grant WP3 implementation authorization. WP3, WP4, and WP5 remain gated by separate authorization and exact-head evidence. Merge, release, deployment, and runtime activation remain HOLD.
