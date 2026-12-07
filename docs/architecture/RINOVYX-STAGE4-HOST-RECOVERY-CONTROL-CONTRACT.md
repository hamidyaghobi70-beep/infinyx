# RINOVYX — Stage 4 Host Recovery-Control Capability Contract

- **Document ID:** `RINOVYX-CONTRACT-STAGE4-HOST-RECOVERY-001`
- **Version:** 1.0
- **Status:** HOST-NEUTRAL REQUIREMENTS — NO PROVIDER SELECTED
- **Date:** 2026-12-07
- **Scope:** External recovery-generation control and aggregate key-use authority for encrypted Memory persistence
- **Implementation authorization:** NOT GRANTED

## 1. Purpose and separation of concerns

This contract defines the minimum host/control-plane capabilities required before encrypted SQLite Memory persistence can be made writable. It deliberately separates three capabilities that must not be conflated:

1. **Secret custody:** securely provision, retrieve, version, restrict, and recover encryption/index keys.
2. **Recovery-generation control:** detect stale database generations after restore, rollback, or clone and prevent writes until explicit re-authorization.
3. **Nonce/key-use accounting:** enforce aggregate per-key invocation and cumulative-block limits across every instance able to use a key.

A product that provides only secret storage does not satisfy items 2 or 3. No host provider is selected by this document.

## 2. Threat and failure model

The design must tolerate or fail closed under:
- process crash/restart between reservation, encryption, and SQLite CAS;
- concurrent process startup and concurrent reservation attempts;
- host/control-plane network outage or timeout;
- ambiguous response where a reservation or generation advance may have committed;
- restoration of an older database backup or filesystem snapshot;
- writable clone/fork of a database and its key material;
- stale process attempting to write after a newer recovery generation was authorized;
- missing, corrupt, duplicated, or inaccessible external control state;
- key rotation interrupted at any step.

The control plane is not assumed to be available during all runtime operations. Its outage behavior must be explicit. No failure may silently downgrade to a local counter, stale generation, plaintext storage, or in-memory fallback.

## 3. Required interfaces and semantics

### 3.1 Database identity and generation

The persistence instance has a stable, non-secret database identity and a monotonically increasing recovery generation held outside the database/backup/clone rollback domain.

The host control must provide an operation equivalent to:
- read current authorized generation and binding to database identity/key ID;
- atomically advance or issue a one-time authorization for a restored generation;
- reject stale generation values;
- make concurrent or repeated authorization requests idempotent or unambiguously reject duplicates;
- return a verifiable result that the runtime checks before enabling writes.

The generation state must not be restored when the Memory database is restored. A clone must receive a distinct database identity and must not become writable using the source identity/key-use state without explicit provisioning and authorization.

### 3.2 Aggregate key-use authority

If a key is used by more than one process or instance, a shared authority must atomically reserve usage budget globally for that key. The reservation must include:
- key ID;
- invocation units;
- cumulative encrypted-block units;
- unique reservation/request identity;
- durable committed outcome or an unambiguous recovery query.

Reservations are monotonic: failed or ambiguous operations consume the reserved budget. The authority must never decrement or reuse a reservation. The configured invocation limit must be below the NIST SP 800-38D §8.3 outer ceiling of 2^32 for the proposed 96-bit RBG-based IV construction; a separate cumulative-block ceiling is mandatory. Exact lower thresholds remain OPEN pending cryptographic review.

If this authority is unavailable, the service must stop before encryption. If a truly global authority is not available, key sharing across instances is prohibited and any single-instance alternative still needs rollback-safe recovery proof.

### 3.3 Secret custody

The secret facility must support:
- separate key identities for AES-GCM encryption and HMAC address indexing;
- least-privilege retrieval by the dedicated service identity;
- versioned key material and auditable access events;
- controlled provisioning and rotation without exposing key bytes in logs, source control, database files, backups, or adjacent filesystem paths;
- a separately protected recovery mechanism with named custodians;
- explicit behavior for revoked, missing, or unavailable key versions.

Secret retrieval alone does not prove generation freshness or nonce budget.

## 4. Runtime state machine

The runtime must start non-writable and transition only after all checks succeed:

1. **LOCKED:** no Memory writes or encryption.
2. **IDENTITY_CHECK:** verify database identity and assigned service identity.
3. **GENERATION_CHECK:** compare local generation with external authorized generation; reject stale, unknown, cloned, or ambiguous state.
4. **KEY_CHECK:** resolve the required key IDs and verify key availability/status without exposing key material.
5. **USAGE_CHECK:** obtain the authoritative per-key usage state and verify remaining invocation/block budget.
6. **INTEGRITY_CHECK:** validate database/schema/envelope and recovery status.
7. **WRITABLE:** permit operations only after all prior checks pass.

Any failure or ambiguous outcome returns to **LOCKED**. There is no automatic transition to a fresh empty database, in-memory store, previous generation, or plaintext mode.

## 5. Restore and clone protocol

1. Stop the service and isolate the restored database from all writers.
2. Establish a new recovery event and identify the database backup/snapshot and target instance.
3. Obtain external authorization for the restored database identity and a strictly newer recovery generation.
4. Determine whether the prior encryption key's aggregate usage history remains complete and authoritative.
5. If completeness cannot be proven, provision a fresh encryption key with a new key ID before any encryption resumes. Preserve old keys for decryption of existing records and retained backups as required.
6. Verify index-key availability; index-key replacement is not ordinary encryption-key rotation and requires a separately reviewed address-index rebuild.
7. Verify schema, integrity, expiry/retention, and backup state.
8. Run restore/recovery validation in isolation. Enable writes only after explicit successful verification and recorded operator approval.

A restored local SQLite usage ledger is never accepted as proof of aggregate key-use history by itself.

## 6. Outage and ambiguous-result rules

- Secret facility unavailable: remain LOCKED; no writes.
- Generation authority unavailable: remain LOCKED; no writes.
- Usage reservation unavailable or ambiguous: do not encrypt; resolve by querying the same idempotency/reservation identity. If unresolved, remain LOCKED.
- Generation advance response ambiguous: do not start; reconcile externally before retry.
- Stale generation: hard reject and alert.
- Usage limit exhausted or uncertain: stop before encryption and rotate through the approved maintenance procedure.
- No automatic fallback, reset, local-only continuation, or silent retry with a new reservation identity.

## 7. Candidate-host evaluation checklist

A candidate may be evaluated only from documented API guarantees and a testable service contract. Record evidence for:
- atomic compare-and-set or transaction semantics;
- durability guarantees and failure domains;
- monotonicity and rollback behavior;
- behavior under snapshots, backup restore, cloning, and multi-region failover;
- idempotency and outcome lookup after ambiguous requests;
- concurrent startup and reservation behavior;
- service identity and least-privilege policy;
- key versioning, rotation, recovery, and revocation;
- auditability and retention;
- outage behavior, latency, quotas, and operational cost;
- ability to run controlled failure and recovery drills.

Marketing descriptions such as "secure secrets", "high availability", or "managed KMS" are not sufficient evidence for monotonic generation or aggregate nonce accounting.

## 8. Acceptance gates before WP3

All of the following must be evidenced:
- a selected host facility and exact API contract;
- separate proof for secret custody, generation control, and usage accounting;
- recovery-generation state outside the Memory database rollback domain;
- atomic and idempotent reservation semantics with ambiguous-outcome reconciliation;
- aggregate per-key invocation and cumulative-block limits;
- clone/restore/stale-writer rejection tests;
- crash and concurrent-startup tests;
- named recovery custodian, service identity, concrete filesystem and backup locations;
- independent cryptographic review of the chosen nonce construction and numeric parameters;
- explicit Founder authorization for WP3 implementation.

## 9. Current decision

No host facility is selected. No generation-control or usage-accounting capability has been proven. The 96-bit random-IV plus durable reservation concept remains conditional, not approved for implementation. The recovery and nonce gates remain OPEN. WP3 is **NOT AUTHORIZED**.

This contract is documentation only. It authorizes no code, tests, key generation/provisioning, database creation, migration, runtime wiring, provider connection, live recovery, merge, release, or deployment.
