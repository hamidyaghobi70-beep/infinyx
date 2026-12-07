# RINOVYX Stage 4 — Durable Nonce Budget Authority Contract

**ID:** RINOVYX-CONTRACT-STAGE4-NONCE-AUTHORITY-001  
**Status:** IMPLEMENTATION CONTRACT — NOT A PROVIDER IMPLEMENTATION  
**Scope:** Defines the mandatory contract for a future durable implementation of `MemoryNonceBudgetPort` used by the encrypted SQLite Memory adapter.

## 1. Decision

The Memory encryption adapter must not ship with an in-process, SQLite-local, best-effort, or per-instance nonce counter. A concrete `MemoryNonceBudgetPort` is acceptable only when it provides a single authoritative budget across every process and instance using the same AES key.

Until a provider passes this contract and its independent verification, Memory encryption writes remain disabled. The current adapter's fail-closed dependency is intentional.

## 2. Accounting identity and state

The authority maintains one monotonic accounting record for each immutable encryption-key identity:

- `keyId` (never reused for different key material);
- key generation / activation epoch;
- cumulative reserved invocation count;
- cumulative reserved GCM block usage;
- configured invocation and block ceilings;
- authority generation / fencing value;
- integrity and witness checkpoint metadata.

The accounting key is the encryption key identity, not tenant, process, region, database file, or runtime instance. All writers sharing a key share one budget.

## 3. Atomic reservation

For each encryption attempt, the authority must atomically:

1. Validate that the key identity is active and not revoked or locked.
2. Compute conservative usage from the supplied plaintext and AAD byte lengths.
3. Check both invocation and aggregate block ceilings.
4. Persist the increased counters and a monotonic authority generation in one serializable transaction.
5. Return success only after durable commit and required independent witness acknowledgement.

Concurrent reservations must serialize or use an equivalent linearizable compare-and-swap primitive. No two callers may observe the same pre-reservation state and both commit against it.

A reservation is consumed permanently once committed. It is not refunded after encryption failure, CAS conflict, storage failure, process crash, or abandoned write.

## 4. Conservative GCM usage accounting

The provider must account at least:

- one invocation for every encryption attempt that reaches the encryption operation;
- `ceil(plaintextBytes / 16)` ciphertext blocks;
- `ceil(aadBytes / 16)` AAD authentication blocks;
- one additional GHASH length block.

The provider may account more conservatively, but must never undercount. The implementation must separately enforce the NIST SP 800-38D 2^32 invocation ceiling for 96-bit IV construction and lower operational ceilings selected by cryptographic review. The 2^32 value is an absolute upper bound, not a target.

Exact operational thresholds, cumulative-block limits, and key lifetime require a separate cryptographic approval before provider activation.

## 5. Ambiguous outcomes and failure behavior

- If reservation fails, times out, is rate-limited, or returns an ambiguous result, encryption must not proceed.
- If the caller cannot prove that the authority is current and available, the key is locked for new writes.
- Retrying an ambiguous reservation may burn additional budget; it must never reduce counters or reuse a reservation.
- Quota exhaustion, provider outage, witness outage, stale authority generation, integrity failure, or conflicting state all fail closed.
- No local fallback, offline queue, counter reconstruction from the Memory database, or automatic budget reset is permitted.

## 6. Rollback and restore resistance

The authority must detect rollback to any prior valid snapshot. A database backup or point-in-time restore must not silently restore an older counter.

At minimum, the design needs an independently administered monotonic witness or an equivalent non-rollbackable control plane. The witness must bind the key identity, authority generation, cumulative counters, and checkpoint digest. A provider whose administrator can independently restore both the authority state and its witness to an earlier point does not satisfy this requirement.

After any restore, clone, failover, account recovery, or suspected rollback:
- writes remain locked;
- the restored state is compared against the independent witness;
- any mismatch or uncertainty requires a fresh encryption key identity and fresh budget, or a separately approved recovery procedure;
- the previous key must not be re-enabled merely because its local counter appears valid.

## 7. Key lifecycle

- Key IDs are immutable and never recycled.
- Key rotation creates a new key ID and a new independent budget.
- Old-key decryption may remain available under a separately controlled read policy; old-key encryption is disabled.
- Budget reset is allowed only by activating a new key, never by zeroing counters for an existing key.
- Key custody and nonce-budget administration must be separated from routine runtime administration.
- Recovery requires two-person approval under the Stage 4 SoD matrix.

## 8. Required conformance tests

A concrete provider must pass tests proving:

1. Parallel reservations across multiple clients produce a strictly monotonic, non-overlapping committed counter history.
2. Invocation and block ceilings cannot be exceeded under concurrency.
3. Crash before commit consumes no reservation; crash after commit never rolls it back.
4. A timeout or lost response cannot authorize encryption without a confirmed reservation.
5. Quota exhaustion and provider outage reject writes.
6. Restoring an older authority snapshot is detected against the independent witness.
7. Duplicate writable clones cannot both reserve successfully from the same authority generation.
8. Key rotation starts a new budget and does not reset the old key's counters.
9. Key revocation and authority lock prevent all subsequent reservations.
10. Audit evidence contains no key bytes, nonce secrets, plaintext payloads, or customer data.

Tests must run against the actual candidate provider and its real transaction/consistency semantics, not only an in-memory mock.

## 9. Current implementation boundary

The current `MemoryNonceBudgetPort` interface accepts key ID and byte lengths and deliberately has no implementation. It must remain that way until a provider is independently selected and proven to meet this contract.

This document does not create a Cloudflare project, Durable Object, GitHub witness, secret, credential, account, permission, or runtime binding. It does not authorize Memory writes, migration, merge, release, or deployment.

## 10. Approval gates

Before activation, obtain:
- provider-specific architecture and threat-model review;
- independent cryptographic review of thresholds and accounting;
- recovery tabletop execution and restore/rollback evidence;
- independent custodian acceptance and verified administrative separation;
- exact-head CI and integration tests against the selected provider;
- separate Founder approval for provider resource creation and runtime wiring.
