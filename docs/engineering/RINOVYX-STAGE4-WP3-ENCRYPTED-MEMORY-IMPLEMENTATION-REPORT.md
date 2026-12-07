# RINOVYX Stage 4 — WP3 Encrypted Memory Implementation Report

**Document ID:** RINOVYX-REPORT-STAGE4-WP3-ENCRYPTED-001  
**Status:** IMPLEMENTATION SLICE REGISTERED — DRAFT PR / NOT RUNTIME-ACTIVE  
**Date:** 2026-12-07  
**Repository:** hamidyaghobi70-beep/infinyx  
**Implementation branch:** feat/stage4-memory-persistence-v1  
**Pull request:** #160 — https://github.com/hamidyaghobi70-beep/infinyx/pull/160  
**Base:** release/core-engine-b01-baseline @ b51ddb532cf8a8ad7a1b0d44caaa796a6302b49b

## 1. Authorization and scope

Founder authorized Stage 4 implementation on 2026-12-07. Work began on a separate feature branch and a draft pull request. The authorization is applied to implementation work within the approved Stage 4 architecture; it does not authorize merge, runtime activation, production data access, provider provisioning, restore, release, or deployment.

## 2. Implemented slice

Added src/core/encrypted-memory-store.ts with EncryptedMemoryStore, a decorator over the existing atomic VersionedMemoryPort.

- AES-256-GCM encrypts the exact serialized JSON string received from GuardedMemoryPort.
- A 96-bit CSPRNG IV and 128-bit authentication tag are used.
- Authenticated additional data binds envelope version, encryption key ID, pinned index key ID, and the opaque namespace/key address.
- Namespace and key are replaced by separate domain-separated HMAC-SHA-256 tokens using a dedicated index key and length-prefixed UTF-8 input.
- The index key ID is pinned; online index-key rotation is intentionally rejected.
- Historical encryption keys are selected by key ID; no automatic fallback or plaintext mode exists.
- All six MemoryPort/versioned operations are implemented by delegating once to the backing atomic store. CAS and tombstone semantics remain owned by the backing store.
- Expired records are retired with deleteIf using the observed version; contention causes bounded re-read, never stale return.
- Stored records require a strict versioned envelope, operational-nonsensitive classification, a type-specific validator, and expiry.
- The helper defaults TTL to seven days; configured maximum cannot exceed 30 days.
- The record-type allowlist defaults to empty, so writes are denied until an explicit reviewed validator is supplied.
- A 64 KiB plaintext and 96 KiB encrypted-envelope bound is enforced.
- The SQLite backing store now requires a service-owned private POSIX directory, creates database files with mode 0600, rejects symlink/special-file paths, and verifies owner/mode on POSIX. Windows ACL enforcement remains a host deployment responsibility.
- SQLite Memory schema is versioned through PRAGMA user_version. Legacy version-zero tables are validated before the version advances; unknown future versions and incompatible layouts fail closed.
- A bounded maintenance scan returns only opaque present-record addresses. EncryptedMemoryStore.sweepExpired paginates those addresses and retires expired entries using version-checked deleteIf, preserving tombstones and leaving conflicting live writes untouched.

## 3. Mandatory external capabilities — deliberately not implemented as local fallbacks

The adapter requires:
1. A host-managed encryption/index key provider with distinct 32-byte encryption and index keys.
2. A durable, irreversible, aggregate nonce-budget reservation authority shared across every instance. Reservation must atomically account for one invocation and conservative aggregate GCM block usage using plaintext/AAD byte lengths; it must occur before encryption and remain consumed after failed encryption or CAS conflict.
3. A pinned index-key ID and separately governed key custody/recovery process.

No in-memory nonce allocator, environment-only production key store, local SQLite nonce ledger, Cloudflare project, GitHub witness, or provider resource was created. A local counter would not satisfy the rollback-resistant aggregate nonce requirement and is intentionally not substituted.

## 4. Tests added

test/core/encrypted-memory-store.test.ts covers:
- encrypted value and opaque namespace/key metadata at rest;
- successful close/reopen round trip;
- empty allowlist default-deny;
- nonce reservation consumption after CAS conflict;
- expiry retirement and tombstone preservation;
- authentication-tag tampering fail-closed behavior;
- rejection of an unexpected index-key ID;
- address/AAD binding against ciphertext relocation;
- fail-closed behavior when the nonce authority is unavailable;
- rejection of shared encryption/index key material;
- restrictive POSIX database/directory permissions and rejection of a shared parent directory;
- schema version initialization, safe version-zero migration preserving rows, and rejection of future/incompatible schemas;
- paginated expiry sweeping with opaque cursors and preservation of non-expired records.

## 5. CI evidence

Initial implementation head e9d59aac484e6b4caca948c146500e23273656dd completed repository CI run 47874705407 with all four jobs successful: Ubuntu, macOS, Windows, and Dependency Security Audit.

The implementation then raised package.json and lockfile engine floor to Node.js >=22.13.0 and added an exact Node.js 22.13.0 CI job. The exact Node.js 22.13.0 job passed on head 371a3b9722b0afb11c1f1154576a50f3dcb3178f. Subsequent POSIX filesystem-hardening changes produced head 98931d4a893fc3342b333c0d62a4982ac5564574; Linux and dependency audit passed, with Windows/macOS and exact-floor checks tracked. Subsequent nonce-budget block accounting, address-binding, nonce-outage, and key-separation tests advanced the live PR head to bf9aef171ef695eee4c20f3d3028d0a65978af5f. The exact head bf9aef171ef695eee4c20f3d3028d0a65978af5f passed CI run 47875936085 across all five jobs: Ubuntu, macOS, Windows, exact Node.js 22.13.0 minimum runtime, and Dependency Security Audit. Subsequent SQLite schema-versioning changes advanced the head to 6900b4afaef53c567926d458fa714df781fba991. Bounded expiry-sweep implementation and tests advanced the current PR head to 380c1a0f49697f01e9ba198f4163b28f3116bd12; its full CI rerun is pending.

## 6. Not complete / not approved for runtime

- No production host-managed key provider.
- No durable anti-rollback nonce-budget service or tested witness.
- No active independent recovery custodian account/permissions.
- No key generation, key backup, key rotation, or recovery drill.
- No approved application record types; allowlist remains empty.
- Windows ACL enforcement and deployment verification, plus backup/restore integration, remain pending.
- No runtime composition-root wiring; existing SQLite Memory remains unencrypted if used directly. It must not be used for sensitive records.
- No provider connection, account invitation, permission grant, migration, restore, merge, release, or deployment.

The adapter is an implementation slice, not a production-ready persistence subsystem. Runtime activation must remain disabled until every dependency and recovery gate is satisfied and separately approved.

## 7. Current decision

**WP3 implementation: IN PROGRESS.**  
**PR #160: OPEN / DRAFT / NOT MERGED.**  
**Runtime activation: HOLD.**  
**Production readiness: NO-GO.**
