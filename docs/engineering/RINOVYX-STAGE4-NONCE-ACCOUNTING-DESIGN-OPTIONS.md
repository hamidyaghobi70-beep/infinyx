# RINOVYX — Stage 4 Rollback-Safe Nonce Accounting Options

- **Document ID:** `RINOVYX-DESIGN-STAGE4-NONCE-001`
- **Version:** 1.0
- **Status:** DESIGN OPTIONS — PROVISIONAL RECOMMENDATION; TECHNICAL PROOF REQUIRED
- **Date:** 2026-12-07
- **Related review:** `RINOVYX-REVIEW-STAGE4-CRYPTO-001`
- **Implementation authorization:** NOT GRANTED

## 1. Problem statement

AES-256-GCM requires nonce uniqueness for each encryption key. A 96-bit random nonce is a common construction, but uniqueness is probabilistic. A per-key invocation and cumulative-block ceiling is also required. A process-local counter resets after restart. A counter stored only in the database can roll back when an older backup or snapshot is restored. A clone can also create two writable copies with identical key and nonce state.

The current VersionedMemoryPort contract has no nonce-reservation primitive. This document compares design options; it does not authorize implementation or select a cryptographic construction as certified.

## 2. Option comparison

| Option | Restart | Crash | Backup restore / rollback | Assessment |
|---|---|---|---|---|
| Process-local counter | Unsafe reset | Unsafe reset | Unsafe | Reject |
| SQLite-only counter with transactionally committed reservation | Safe if DB history is continuous | Gaps are safe; committed reservations survive | Counter can roll back | Reject as a complete solution |
| External durable monotonic allocator | Safe if allocator is truly durable | Gaps are safe | Safe only if allocator is outside rollback/clone domain | Strongest technical separation; depends on available host facility |
| Random 96-bit nonce plus durable DB usage ledger and mandatory fresh key on every restore/clone | Probabilistic nonce uniqueness; ledger survives ordinary restart | Reservation-first creates safe gaps | Safe only if restore/clone gate cannot be bypassed and a fresh key is installed before writes | Practical provisional option; requires enforceable recovery gate |

## 3. Provisional preferred direction

Subject to cryptographic and host-runtime review, the practical candidate is:

1. Generate a fresh 96-bit nonce using the operating system CSPRNG for every AES-GCM encryption. Never derive it from timestamps, process IDs, counters alone, or user-controlled values.
2. Maintain per-encryption-key invocation count and cumulative encrypted-block count in a dedicated metadata ledger, separate from application records and Memory payloads.
3. Reserve usage **durably before encryption**. A reservation is consumed even if encryption, CAS, or the caller later fails. Gaps are acceptable; decrementing or reusing reservations is prohibited.
4. The reservation update must be serialized and durable under the single-owner model. It must not be part of a transaction that can roll back after a nonce has been used. Exact SQLite transaction boundaries and FULL-sync behavior require implementation-level proof.
5. Define limits for both invocations and cumulative 16-byte blocks per key, with a conservative operational stop threshold below the cryptographic maximum. Numeric values remain OPEN until workload, security target, and chosen nonce construction are reviewed.
6. On ledger unavailability, corruption, ambiguity, or exhaustion, fail closed before encryption. Never reset a counter to zero to recover.
7. Every backup restore, database clone, snapshot rollback, or uncertain recovery must enter a non-writable recovery state. Before writes resume, install a fresh encryption key with a new key ID and reconcile/re-encrypt the restored records under the reviewed offline maintenance procedure. If this cannot be proven complete, remain HOLD.
8. The startup path must verify a recovery-generation/activation record held outside the database backup/clone domain. The exact host-managed mechanism must be selected and tested. If the host facility cannot make old restored generations ineligible for writes, this option is not sufficient and an external monotonic allocator is required.

This candidate does not make random nonce collisions impossible. The usage ceiling must bound collision risk to an explicitly accepted level, and the exact calculation must be reviewed.

## 4. External monotonic allocator alternative

An allocator external to the database can reserve monotonically increasing nonce values and remain unaffected by database restore. It must provide atomic reservation, durable persistence, concurrency safety, non-rollback guarantees, and recovery semantics. A deterministic 96-bit nonce may be formed from a per-key fixed prefix plus a monotonic counter only if prefix uniqueness per key, counter width/exhaustion, allocator state, key identity, and clone behavior are all proven.

A generic filesystem file, ordinary backup, or process memory is not automatically a non-rollbackable monotonic allocator. A host-managed secret store is not assumed to provide counters or atomic increment unless its actual contract proves those capabilities.

## 5. Required decisions and proof obligations

Before WP3:
- Select the nonce construction and define the accepted collision/security bound.
- Define per-key invocation and cumulative-block limits, reservation atomicity, and stop threshold.
- Prove reservation survives process crash and ordinary restart without reuse.
- Prove restore/clone/rollback is detected before any encryption write can occur.
- Specify the external recovery-generation mechanism and its failure behavior.
- Prove key rotation after restore is restart-safe and all rows remain decryptable until re-encryption is complete.
- Test exhausted, missing, corrupt, stale, and ambiguous ledger states.
- Obtain independent cryptographic review of the final construction and parameter values.

## 6. Governance

This is a provisional design comparison. It is not a cryptographic certification and does not close the nonce-accounting gate. WP3 implementation remains **NOT AUTHORIZED**. No code, tests, database, keys, migrations, runtime wiring, live operation, merge, release, or deployment were performed or authorized.


## 7. Standards-bound invocation and aggregate-key limits — review update

For the 96-bit random-IV/RBG-based construction, NIST SP 800-38D §8.3 sets a maximum of 2^32 authenticated-encryption invocations under a given key, aggregated across all instances that use that key. This is a hard outer bound, not an operational target. The configured stop/rotation threshold must be lower and justified by the accepted security margin and expected workload.

The design must also account for cumulative encrypted blocks under each key; invocation count alone is insufficient. Usage accounting is global to the key, not local to a process, database copy, tenant, or deployment. Key reuse across clones/environments is prohibited unless a shared, rollback-safe accounting authority covers all uses.

The exact lower operational invocation threshold and cumulative-block ceiling remain OPEN. Do not infer either value from the 2^32 outer bound. The final parameter set requires independent cryptographic review.

Reference: NIST SP 800-38D §§8 and 8.3, https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-38d.pdf
