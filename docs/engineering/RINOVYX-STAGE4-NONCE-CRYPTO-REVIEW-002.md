# RINOVYX — Stage 4 Nonce and Key-Lifecycle Focused Review

- **Document ID:** `RINOVYX-REVIEW-STAGE4-NONCE-002`
- **Version:** 1.0
- **Date:** 2026-12-07
- **Scope:** Read-only cryptographic design review of nonce-accounting proposal v1.0 and technical specification v1.2
- **Status:** DESIGN FINDINGS — NONCE GATE OPEN
- **Implementation authorization:** NOT GRANTED

## 1. Executive finding

The provisional direction (96-bit CSPRNG nonces, durable reservation-first usage accounting, and a mandatory recovery gate) is directionally reasonable, but it is not yet a complete or provable AES-GCM nonce-control design.

A material missing constraint is the per-key invocation ceiling for the RBG-based/random-IV construction. NIST SP 800-38D §8.3 states that the total number of authenticated-encryption invocations shall not exceed 2^32 for the RBG-based IV construction, aggregated across all instances using the given key. Therefore, 2^32 is a standards ceiling, not a suggested operational target. The actual configured stop threshold must be lower and must also account for cumulative encrypted blocks and the selected security margin.

NIST also requires the probability of repeating an IV under the same key across distinct inputs to be no greater than 2^-32 (§8). A random 96-bit nonce does not make collisions impossible.

## 2. Confirmed design requirements

1. If 96-bit random IVs are retained, count all encryptions under a key across every process, instance, restored copy, and environment that can use that key.
2. Enforce a hard upper bound no greater than 2^32 invocations per key for the RBG-based construction. Set a lower operational rotation/stop threshold after workload and security-margin analysis.
3. Track cumulative encrypted data/blocks per key as a separate limit; an invocation counter alone is insufficient.
4. Reserve usage before encryption. A reservation is consumed even if encryption or the later CAS operation fails. Gaps are safe; rollback or reuse is not.
5. The ledger must be serialized and durable across ordinary process crashes/restarts. It must not be possible to restore an older ledger and continue encrypting with the same key.
6. Database backup, snapshot rollback, clone, or uncertain recovery must keep writes disabled until an external recovery-generation control proves the restored copy is authorized and its key-use history is safe.
7. If that proof is unavailable, install a fresh encryption key with a new key ID before any encryption resumes. Old keys remain available for decrypting restored records until re-encryption and backup-retention conditions are satisfied.
8. A host secret-injection service is not automatically a monotonic counter, rollback detector, or atomic allocator. Its actual API and guarantees must be evaluated separately.
9. If the host cannot provide a reliable recovery-generation barrier, use a genuinely external monotonic allocator outside the database/snapshot rollback domain, or keep the persistence feature non-writable.

## 3. Recovery-generation control: minimum capability contract

Any proposed host/control-plane mechanism must demonstrate all of the following:

- durable state outside the Memory database, its backups, and the snapshot/clone domain being recovered;
- atomic generation advancement or equivalent one-time recovery authorization;
- a runtime-verifiable binding between the active database identity, generation, and encryption key ID;
- stale-generation rejection before the first write/encryption operation;
- safe behavior under concurrent startup, process crash, network/control-plane outage, and ambiguous responses;
- no automatic fail-open or fallback to an old generation;
- an auditable operator recovery procedure and tested key rotation/re-encryption sequence.

A generic environment variable containing a key, or a secret manager that only stores/retrieves secret versions, does not by itself satisfy this contract.

## 4. Decision on current options

- Process-local counter: **REJECTED**.
- SQLite-only counter: **REJECTED as a complete rollback-safe solution**.
- 96-bit random nonce plus a durable ledger and mandatory external recovery gate: **CONDITIONAL CANDIDATE**, subject to the 2^32 hard ceiling, lower operational threshold, cumulative-block limit, and proof of the recovery gate.
- External monotonic allocator: **ALTERNATIVE**, subject to atomicity, durability, rollback-domain separation, clone behavior, and recovery proof.

No exact operational threshold is selected in this review. No host provider is selected. No cryptographic certification is claimed.

## 5. Required next work

1. Reconcile the 2^32 NIST ceiling and aggregate-key accounting into the nonce options, technical specification, and runbook.
2. Define a conservative operational invocation threshold and cumulative-block threshold from the expected workload and accepted security margin.
3. Specify the recovery-generation control API/contract independently of ordinary secret injection.
4. Compare actual candidate host facilities only after their documented guarantees are available.
5. Obtain independent cryptographic review of the final parameters and construction before WP3.

## 6. Sources

- NIST SP 800-38D, §8 (IV uniqueness requirement) and §8.3 (invocation limits): https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-38d.pdf
- NIST SP 800-38D publication page and revision activity: https://csrc.nist.gov/pubs/sp/800/38/d/r1/2prd

## 7. Governance

This is a documentation-only review. It does not authorize implementation, tests, key generation/provisioning, database creation, migrations, runtime wiring, or live operations. WP3 remains **NOT AUTHORIZED**. Merge, release, deployment, and Agent/Tool/Provider activation remain **HOLD**.
