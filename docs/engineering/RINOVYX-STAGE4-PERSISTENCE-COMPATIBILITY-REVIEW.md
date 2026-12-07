# RINOVYX — Stage 4 Persistence Technical Compatibility Review

- **Document ID:** `RINOVYX-REVIEW-STAGE4-PERSIST-COMPAT-001`
- **Version:** 1.0
- **Status:** FOCUSED READ-ONLY REVIEW — FINDINGS RECORDED; NO IMPLEMENTATION AUTHORIZATION
- **Reviewed baseline:** `integration/infinyx-core-runtime-v1` at `c7e029b0916ec178ec636fb0efcb8ff5720bc327`
- **Reviewed specification:** `RINOVYX-SPEC-STAGE4-PERSIST-TECH-001`, blob `eb8bf475e66a687db9087a9f65b5aa1254e54cfe`
- **Scope:** MemoryPort / VersionedMemoryPort / GuardedMemoryPort / SQLiteVersionedMemoryStore compatibility only

## 1. Executive result

The proposed encryption decorator can preserve the existing public contracts, but the current proposal is **not implementation-ready**. Three design clarifications are required before WP3: (1) opaque persisted addressing because the current guarded address includes the tenant identifier in plaintext SQLite routing columns; (2) exact decorator behavior for the GuardedMemoryPort serialized-string boundary; and (3) safe key re-encryption without pretending the existing public CAS contract supports a ciphertext-only revision-preserving update.

No code, package, database, key, migration, or runtime configuration was changed.

## 2. Source facts confirmed at the exact reviewed commit

1. `MemoryPort` exposes asynchronous `read`, `write`, and `delete`; `VersionedMemoryPort` adds `readVersioned`, `writeIf`, and `deleteIf`. CAS must be atomic, versions are monotonic safe integers, and deletion tombstones prevent stale recreation.
2. `GuardedMemoryPort` implements `VersionedMemoryPort`. It validates and JSON-serializes values before calling the backing store. Its default maximum serialized value is 65,536 UTF-8 bytes. For versioned calls, it delegates to the backing store's corresponding versioned method; it does not emulate CAS with separate reads and writes.
3. `GuardedMemoryPort.resolve()` maps the trusted scope into an inner namespace of `encodeURIComponent(tenantId)/encodeURIComponent(namespace)`; the key remains the supplied key. These routing values are passed to the backing store.
4. `SQLiteVersionedMemoryStore` stores the namespace and key as SQLite primary-key columns, and the serialized value in `value_json`. Its `writeIf` and `deleteIf` use `BEGIN IMMEDIATE` transactions and update the value/revision atomically. Successful logical mutations increment the revision; tombstones are retained.
5. The SQLite adapter currently persists JSON plaintext, does not enforce restrictive filesystem permissions, and is not wired into the server composition root.

## 3. Required compatibility rules for the encryption decorator

The decorator must itself implement the complete `VersionedMemoryPort` interface and sit directly between `GuardedMemoryPort` and `SQLiteVersionedMemoryStore`.

- The GuardedMemoryPort sends the decorator a JSON **string**, not the original object. Encrypt the exact UTF-8 bytes of that serialized string. On reads, authenticate and decrypt first, then return the original serialized string to GuardedMemoryPort, which performs its existing JSON parse.
- SQLite's current adapter applies `JSON.stringify` to values. Therefore the encrypted decorator value will be stored as a JSON-encoded string in `value_json`. This is compatible and contains no plaintext payload, but the technical spec and tests must describe this exact two-layer serialization rather than imply raw ciphertext bytes are stored directly.
- `readVersioned` must preserve the store's `exists` and `version` fields exactly; decrypt only when `exists === true`. A stored JSON `null` is represented by the Guarded layer's serialized string `"null"`, and must remain distinct from a missing row.
- `writeIf` must encrypt before invoking the backing store's single atomic `writeIf`; `deleteIf` must delegate to the backing store's single atomic `deleteIf`. No read-then-write or read-then-delete emulation is permitted.
- A failed encryption must occur before any backing-store mutation. A decryption/authentication failure must throw and must never be translated into missing/null.
- The decorator must preserve all CAS result variants and never change a version itself.

## 4. Blocking design findings

### F-01 — Plaintext tenant routing metadata

**Severity: HIGH — resolve before implementation.**

The current GuardedMemoryPort creates the backing namespace using the encoded tenant identifier and namespace, and SQLite persists namespace/key in plaintext primary-key columns. Encoding is not encryption or pseudonymization. This conflicts with the WP2 security design statement that tenant names/identifiers must not be persisted in namespace/key.

Required resolution: define a deterministic opaque address derivation before SQLite (for example, keyed HMAC tokens for the fully scoped namespace and key, using a separately identified index key). The design must define domain separation, canonical input encoding, key custody/rotation, collision assumptions, migration/rebuild behavior, and whether opaque tokens are used consistently for AAD. Do not silently change GuardedMemoryPort's public contract or assume raw identifiers are harmless. The exact approach remains a technical decision, not an implementation instruction.

### F-02 — AAD must bind the post-scope opaque address

**Severity: HIGH — resolve with F-01.**

The current proposal says AAD binds the exact stable backend address. Once F-01 is resolved, AAD must bind the canonical opaque backend address actually used for SQLite lookup, plus the fixed envelope format/version. It must not bind mutable timestamps, payload fields, CAS revision, or values that change during normal updates. The byte encoding must be length-delimited/canonical and covered by test vectors. AAD must not reintroduce tenant identifiers into stored metadata or diagnostics.

### F-03 — Key rotation cannot use the current public CAS API for revision-preserving re-encryption

**Severity: HIGH — current proposal already recognizes this limitation, but the operational path must be explicit.**

The public `writeIf` operation is a logical mutation and increments the CAS revision. The current SQLite adapter exposes no ciphertext-only compare-and-swap operation that replaces the stored envelope while preserving the logical revision. Therefore the public VersionedMemoryPort contract cannot safely perform the proposed revision-preserving physical re-encryption by itself.

Safe initial option: use a documented exclusive maintenance window, stop new Memory writes, drain/close the owning process, take and verify a backup, re-encrypt using a separately reviewed offline/maintenance procedure, verify every row and key ID, then reopen. If this cannot be made atomic and restart-safe, do not rotate in place; design a new versioned internal maintenance primitive and obtain separate review before implementation. Never perform a read followed by unconditional write.

### F-04 — Error categories are wrapped at the GuardedMemoryPort boundary

**Severity: MEDIUM.**

Backing-store exceptions are caught by `GuardedMemoryPort.callStore()` and surfaced as `MEMORY_BACKEND_FAILED` with the original cause. The proposed internal categories (expired, key unavailable, authentication failed, corrupt envelope, etc.) will not automatically become stable public error codes. Define which bounded category is logged/recorded internally, how the cause chain is redacted, and which single fail-closed public error remains visible. Do not expose paths, keys, plaintext, raw identifiers, or crypto material.

## 5. Non-blocking validation notes

- The 65,536-byte default plaintext limit already exists in GuardedMemoryPort, but it is configurable. The future runtime composition must pin the approved value; do not assume every caller uses the default.
- The proposed depth, property-count, array-length, and per-string limits are not enforced by the current GuardedMemoryPort. They require a separate strict envelope validator and exact boundary tests.
- The 98,304-byte encrypted-envelope ceiling is plausible as a conservative cap, but must be proven with worst-case key ID/metadata and base64url lengths. It must not replace the 65,536-byte plaintext guard.
- Expiry and record-type allowlist enforcement do not exist in the reviewed GuardedMemoryPort or SQLite adapter. They must be enforced by the persistence boundary before returning a record; with the initial allowlist empty, all application record types remain rejected.
- AES-GCM nonce uniqueness is probabilistic when random nonces are used. The implementation review must define a per-key usage ceiling and rotation threshold; do not claim collision impossibility.
- The current SQLite store's `value_json` column stores a JSON string. Tests must inspect the database, journal, backups, and logs to verify no plaintext payload survives anywhere.

## 6. Required spec amendments before WP3

1. Define opaque address derivation and index-key lifecycle; reconcile F-01 and F-02.
2. State explicitly that the encryption decorator receives/returns the serialized JSON string from GuardedMemoryPort and that SQLite stores a JSON-encoded encrypted string.
3. Specify exact atomic delegation for all six MemoryPort/VersionedMemoryPort methods.
4. Choose the initial key-rotation procedure; the current public CAS contract alone cannot preserve revision during physical re-encryption.
5. Define internal error-category handling and redaction through GuardedMemoryPort's wrapper.
6. Prove byte-size limits, schema validator bounds, expiry enforcement, nonce usage ceiling, and failure/restart behavior with exact-head tests.

## 7. Governance

This is a focused read-only compatibility review, not a full Stage 4 re-audit. The findings are recorded for the next technical-spec revision. WP3 implementation remains **NOT AUTHORIZED**. No code, tests, package files, database, keys, migrations, runtime wiring, Agent/Tool/Provider activation, merge, release, or deployment were performed.
