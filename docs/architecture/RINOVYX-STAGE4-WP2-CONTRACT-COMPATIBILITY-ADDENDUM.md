# RINOVYX — Stage 4 WP2 Contract Compatibility Addendum

- **Document ID:** `RINOVYX-DESIGN-STAGE4-WP2-COMPAT-001`
- **Version:** 1.0
- **Status:** TECHNICAL FINDING — DESIGN CLARIFICATION
- **Reviewed baseline:** `integration/infinyx-core-runtime-v1`
- **Commit:** `c7e029b0916ec178ec636fb0efcb8ff5720bc327`
- **Implementation authorization:** NOT GRANTED

## 1. Finding

A read of the exact integration source resolves an important integration detail that the general WP2 security design must make explicit.

The existing `GuardedMemoryPort`:
1. validates the caller value;
2. serializes it to a JSON string;
3. enforces the 64 KiB UTF-8 limit;
4. tenant-prefixes the namespace;
5. sends that serialized string to its backing `MemoryPort`;
6. parses the returned serialized string after reading.

The existing `SQLiteVersionedMemoryStore` then JSON-serializes the value it receives. In the guarded composition, this means the serialized JSON string is itself stored as a JSON string by SQLite. On read, SQLite decodes the outer JSON string, and GuardedMemoryPort parses the inner JSON string. This is the current adapter contract and must be preserved unless an explicit contract revision is approved.

## 2. Compatible encryption placement

The lowest-risk compatible design is a decorator between `GuardedMemoryPort` and `SQLiteVersionedMemoryStore`:

```
Module / Core caller
        |
        v
GuardedMemoryPort
  - validates input
  - policy + audit
  - tenant namespace
  - canonical JSON string
        |
        v
EncryptedVersionedMemoryStore (proposed decorator)
  - receives the canonical JSON string
  - encrypts/decrypts it
  - preserves CAS result/version semantics
        |
        v
SQLiteVersionedMemoryStore
  - stores encrypted envelope as a JSON string
  - owns SQLite transactions and CAS revisions
        |
        v
Dedicated Memory database file
```

The proposed decorator must implement the existing `VersionedMemoryPort` interface and delegate the atomic CAS operations to the SQLite store. It must not split a CAS operation into separate read/write calls.

The encryption decorator must:
- accept only the serialized string shape emitted by GuardedMemoryPort;
- encrypt before calling the SQLite store;
- store only a bounded ciphertext envelope string in SQLite;
- decrypt and authenticate before returning a serialized string to GuardedMemoryPort;
- pass through missing-record results and CAS versions unchanged;
- preserve the distinction between a missing record and a stored JSON `null`;
- fail closed on malformed envelope, unsupported format, unknown key ID, or authentication failure;
- never convert decryption failure to missing data;
- never log plaintext or key material.

This placement avoids modifying `MemoryPort`, `VersionedMemoryPort`, `GuardedMemoryPort`, or the existing SQLite transaction/CAS implementation solely to add encryption.

## 3. Envelope and revision separation

Three independent version concepts must remain distinct:

| Value | Meaning | Owner |
|---|---|---|
| SQLite CAS revision | Monotonic per-address mutation counter and tombstone protection | SQLite store |
| Cipher envelope version | Format/algorithm/key metadata needed to decrypt the stored ciphertext | Encryption decorator |
| Memory schema version | Version of the logical WP1 record payload and migration lineage | Record contract |

A key rotation may change ciphertext and envelope metadata without changing the logical Memory record. Whether such re-encryption increments the CAS revision must be specified before implementation; it must not silently invalidate application-level optimistic concurrency assumptions.

Schema migration changes the logical record envelope and must use the approved migration procedure. It must not reset CAS revisions.

## 4. Size accounting

The GuardedMemoryPort currently limits the serialized plaintext JSON value to 64 KiB before the backing store is called. Encryption adds envelope and encoding overhead.

The implementation specification must therefore define:
- maximum plaintext serialized size (the current 64 KiB guard default);
- maximum encrypted envelope size accepted by the decorator and SQLite adapter;
- strict bounds on key ID, nonce, tag, and encoded ciphertext lengths;
- rejection behavior if encrypted storage size exceeds the configured limit.

The encryption layer must not silently truncate or compress payloads to evade the guard limit.

## 5. Address and audit metadata

GuardedMemoryPort uses tenant-prefixed namespace values for backend addressing and includes namespace/key in its access audit events. Therefore:
- namespace and key must remain opaque, non-sensitive identifiers;
- customer names, email addresses, phone numbers, IBANs, tokens, and raw external IDs must not be used as address segments;
- any encryption AAD binding to namespace/key must use the exact stable backend address representation;
- audit events must continue to exclude payload contents and secrets.

This is a policy requirement; the current generic segment validator does not itself detect personal data or secrets. WP1's allowlist and address rules must close that gap before production use.

## 6. Contract and error behavior

No change is proposed to:
- `MemoryPort.read/write/delete` signatures;
- `VersionedMemoryPort.readVersioned/writeIf/deleteIf` signatures;
- version-0 behavior for never-seen addresses;
- tombstone retention and stale-writer rejection;
- missing versus stored-null behavior on the versioned API;
- GuardedMemoryPort policy, audit, tenant prefix, and fail-closed behavior.

The decorator must surface cryptographic/backend failures as rejected operations. GuardedMemoryPort will wrap backing-store errors as `MEMORY_BACKEND_FAILED` and emit its existing best-effort failure event. No cryptographic error may be mapped to `null`, `not_found`, or a successful result.

## 7. Required tests for this design

- plaintext payload does not appear in the SQLite database file or SQLite journal;
- ciphertext envelope round-trips through GuardedMemoryPort;
- tampered ciphertext, nonce, tag, key ID, and format fail closed;
- wrong or unavailable key fails closed;
- missing record remains missing;
- stored JSON `null` remains distinguishable via `readVersioned`;
- CAS conflict/version/tombstone semantics remain unchanged through the decorator;
- legacy `write/delete` update revisions exactly once;
- encrypted envelope size is bounded;
- key rotation and crash/restart do not cause version rollback or stale-write acceptance;
- audit event contains no payload or cryptographic material;
- tests run on the declared minimum supported Node version.

## 8. WP2 disposition

This addendum resolves the adapter placement and contract compatibility question at design level. It does not resolve:
- exact WP1 record-type allowlist and per-type schemas (the prohibited-data policy boundary is Founder-approved);
- retention duration and expiry exceptions;
- Node.js minimum-version decision;
- key provider and recovery custodian;
- backup retention, RPO/RTO, and filesystem operator controls.

WP2 remains a draft until the exact record allowlist and remaining operational decisions are recorded.

No source code, package manifest, database, key, migration, or runtime configuration was changed. No implementation authorization is granted.
