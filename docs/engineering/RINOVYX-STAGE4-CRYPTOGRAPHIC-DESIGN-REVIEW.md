# RINOVYX — Stage 4 Cryptographic Design Review

- **Document ID:** `RINOVYX-REVIEW-STAGE4-CRYPTO-001`
- **Version:** 1.0
- **Status:** FOCUSED ARCHITECTURE-LEVEL REVIEW — FINDINGS RECORDED; NOT A CRYPTOGRAPHIC CERTIFICATION
- **Reviewed specification:** `RINOVYX-SPEC-STAGE4-PERSIST-TECH-001`, version 1.1, blob `4e557e53a26950fcfc162640359171eab3cb16a2`
- **Reviewed baseline:** `integration/infinyx-core-runtime-v1` at `c7e029b0916ec178ec636fb0efcb8ff5720bc327`
- **Scope:** HMAC opaque addressing, canonical framing, AES-256-GCM AAD, nonce accounting, key lifecycle, envelope sizing and failure behavior.

## 1. Executive result

The v1.1 proposal has the correct high-level separation between an index key and an encryption key, and correctly recognizes that HMAC tokens are pseudonymous rather than anonymous. It is not yet ready for implementation. The review identifies one concrete privacy weakness in the underspecified key-token derivation, several byte-level contracts that must be made normative, and a blocking nonce-accounting problem: a per-key usage ceiling cannot be reliably enforced by an in-memory counter or by a counter that can roll back with a restored SQLite backup.

No cryptographic implementation, key generation, database, test, source change, migration, or runtime activation was performed.

## 2. Finding CR-01 — Key-token derivation must be namespace-scoped

**Severity: HIGH — resolve before implementation.**

The current wording says to derive separate namespace and key tokens and apply derivation to the fully scoped namespace/key, but it does not define whether the key-token HMAC input includes the namespace. If the key token is computed from the key alone, identical key names in different namespaces produce identical persisted tokens. That leaks cross-namespace equality and creates avoidable correlation between tenants or logical namespaces.

**Required design:** derive:
- namespace token from the fully scoped namespace, under a namespace-specific domain label;
- key token from the fully scoped namespace **and** the key, under a different address-specific domain label.

This preserves equality only within the same fully scoped address context. Repeated use of the same key under different namespaces must not yield the same key token.

Use the full 256-bit HMAC-SHA-256 output, stored as exactly 43-character unpadded base64url. Decode strictly and reject non-canonical encodings. Do not truncate the digest.

## 3. Finding CR-02 — Canonical HMAC framing must be byte-exact

**Severity: HIGH — resolve before implementation.**

“Length-prefixed UTF-8” is not sufficiently precise by itself. The specification must fix the framing, field order, integer width, byte order, domain labels, and treatment of malformed Unicode.

**Recommended normative framing proposal:**
1. A fixed ASCII protocol prefix and derivation-version byte.
2. A fixed, distinct ASCII domain label for namespace derivation versus full-address derivation.
3. Each variable-length component encoded as an unsigned 32-bit big-endian byte length followed by the exact UTF-8 bytes.
4. Namespace derivation input contains the fully scoped namespace as one component.
5. Address derivation input contains the fully scoped namespace followed by the key as two separate components.
6. Reject values that cannot be encoded as well-formed Unicode scalar sequences; do not silently replace unpaired UTF-16 surrogates.
7. Do not apply Unicode normalization unless the upstream identifier contract explicitly defines it. Hash the exact accepted UTF-8 representation so distinct accepted identifiers are not silently collapsed.

The protocol prefix, version, domain labels, maximum component lengths, and test vectors must be frozen before implementation. HMAC-SHA-256's 256-bit output makes accidental address collisions negligible for this design, but the implementation must still handle a primary-key collision as a hard storage error; it must never overwrite another logical record.

## 4. Finding CR-03 — AAD must authenticate envelope-routing metadata

**Severity: HIGH — resolve before implementation.**

Binding only an unspecified “envelope version and address” leaves room for inconsistent encodings and metadata substitution.

**Recommended AAD structure:** a fixed ASCII protocol/domain prefix, AAD-format version, envelope version, fixed algorithm identifier, key ID, 32 raw bytes of namespace token, and 32 raw bytes of address/key token. Encode variable-length fields with the same explicit length-prefix rule; encode fixed-size tokens as their raw 32-byte values, not their base64url text. Freeze field order and endianness and publish test vectors.

AAD must bind the exact opaque tokens used for the SQLite lookup. It must not include plaintext tenant/namespace/key values, payload, mutable timestamps, CAS revision, or other values that legitimately change during a logical write. Authentication failure must remain a fail-closed backend failure.

## 5. Finding CR-04 — AES-GCM nonce ceiling requires durable, rollback-aware accounting

**Severity: BLOCKING — do not implement until designed.**

A 96-bit CSPRNG nonce is a reasonable AES-GCM starting point, but uniqueness is probabilistic. A per-key invocation ceiling and rotation threshold are necessary. A process-local counter resets after restart and is therefore not a valid enforcement mechanism. A counter stored only inside the SQLite database can roll back when restoring an older backup, undercounting prior invocations made with the same key.

The current VersionedMemoryPort contract does not expose an atomic operation for reserving a nonce-use budget together with the durable mutation. Do not claim that a limit is enforced until this is solved.

Before implementation, select and prove one design:
- a durable, atomic per-key usage ledger whose rollback behavior is explicitly safe; or
- a nonce-allocation construction with a durable uniqueness guarantee and documented crash/recovery semantics.

Whichever design is selected must define:
- maximum encryptions and cumulative authenticated blocks per key;
- atomic reservation semantics, including failed writes and process crashes;
- behavior across backup restore, clone, rollback, and recovery;
- the rule that a restored database must not resume encryption under a key if doing so could reuse nonce state or bypass a usage ceiling;
- rotation before exhaustion, with fail-closed behavior when the usage budget or ledger is unavailable.

The exact numeric ceiling is intentionally left OPEN until the accounting design and expected write volume are known. A volatile counter is explicitly rejected. This review does not certify a particular nonce-generation scheme.

## 6. Finding CR-05 — Key lifecycle separation is sound but operationally incomplete

**Severity: HIGH before production; design prerequisite before implementation.**

Keep the index key distinct from every AES-GCM encryption key. Give each a non-secret key ID and separate lifecycle records. Never store key material or recovery copies beside the database. The index key must remain stable for the database lifetime; changing it requires a separately designed exclusive address-index rebuild and verified recovery procedure. Encryption-key rotation remains distinct from index-key rotation.

The host-managed secret facility and named recovery custodian are still undecided. The application must fail closed if a required key or key ID is unavailable. Old encryption keys must remain available until live data and all retained recovery points no longer depend on them. After restoring a backup, key/nonce accounting must be reconciled before writes resume; if safe reconciliation cannot be proven, require a new encryption key before accepting writes.

## 7. Finding CR-06 — Envelope size and serialization require executable proof

**Severity: MEDIUM — acceptance gate.**

AES-GCM ciphertext length equals plaintext length; the 16-byte tag is separate. Base64url expansion and the envelope JSON plus SQLite's outer JSON-string serialization must be calculated using worst-case key ID and metadata lengths. The proposed 98,304-byte ceiling appears conservative but is not yet proven. Keep the existing 65,536-byte GuardedMemoryPort plaintext limit authoritative and pinned at runtime.

Tests must cover exact maximum and maximum-plus-one inputs, all permitted key-ID lengths, base64url lengths, both JSON serialization layers, and rejection before any backing-store mutation. Inspect the database, journal, backup, temporary files, logs, and errors for plaintext leakage.

## 8. Required design closure before WP3

1. Specify namespace-scoped key-token derivation and canonical HMAC framing.
2. Specify canonical AAD bytes and publish positive/negative test vectors.
3. Design durable nonce-use accounting, including backup rollback and restore semantics; do not use a process-local counter.
4. Define key IDs, independent key custody, rotation, recovery, and post-restore write gating.
5. Prove worst-case envelope-size calculations and strict decoding.
6. Preserve the existing six-method atomic decorator contract, two-layer serialization, CAS revisions, tombstones, and missing-versus-stored-null behavior.
7. Obtain an independent cryptographic implementation review before production acceptance.

## 9. Governance

This is an architecture-level review, not a formal cryptographic audit, certification, or proof of implementation security. WP3 implementation remains **NOT AUTHORIZED**. No code, tests, package files, database, keys, migrations, runtime wiring, Agent/Tool/Provider activation, merge, release, or deployment were performed.
