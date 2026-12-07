# RINOVYX — Stage 4 Memory Persistence Operational Runbook (Draft)

- **Document ID:** `RINOVYX-RUNBOOK-STAGE4-MEMORY-001`
- **Version:** 0.2
- **Status:** OPERATIONAL DRAFT — REVIEW REQUIRED; NOT APPROVED FOR LIVE EXECUTION
- **Applies to:** Future Stage 4 encrypted Memory persistence only
- **F-01 Audit:** Separate system; this runbook does not govern it
- **Implementation authorization:** NOT GRANTED

## 1. Purpose and operating boundary

This runbook defines the intended operator workflow for a future single-process, local SQLite Memory service. It is a planning artifact only. It must not be used to create keys/databases, change host configuration, execute migrations, restore live data, or activate runtime persistence.

The initial record-type allowlist is empty. Until a record type is individually approved and implemented, no application Memory record may be persisted. No customer data, raw messages/conversations, credentials, sessions, bank/payment/financial records, health/biometric/special-category data, or unknown-classification data may be stored.

## 2. Operational identifiers — deliberately unresolved

The following must be completed and approved before a live deployment runbook can be authorized:

| Item | Required value | Status |
|---|---|---|
| Host secret facility | Provider/interface and access policy | PENDING |
| Active encryption key ID | Non-secret identifier | PENDING |
| Recovery key copy location | Independently protected location | PENDING |
| Named recovery custodian | Person/role accountable for recovery | PENDING |
| Service identity | Dedicated OS/service account | PENDING |
| Live Memory directory | Dedicated local filesystem path | PENDING |
| Backup destination | Separate protected location | PENDING |
| Alerting/incident channel | Approved operational destination | PENDING |
| F-01 Audit path | Used only to verify non-overlap | PENDING |

Do not invent defaults for these values. Memory and F-01 Audit must use distinct files, directories, access boundaries, key lifecycle, backup policies, and recovery procedures.

## 3. Approved policy defaults

- One owning Node.js process; local filesystem only.
- Node.js minimum target 22.13.0 with exact-floor CI evidence; Node 22 SQLite API remains experimental.
- Mandatory record expiry; default TTL 7 days; maximum TTL 30 days.
- No implicit TTL refresh on read. Renewal, if ever approved for a record type, must be explicit.
- Seven daily encrypted recovery points stored outside the live database directory.
- RPO 24 hours and RTO 4 hours are planning targets only until repeated restore drills measure them.
- Tombstones are retained until stale-writer risk is bounded.
- No fallback to in-memory storage, `:memory:`, or a newly created empty database after durable storage/key failure.

## 4. Roles and separation of duties

- **Service operator:** checks service health, disk capacity, process ownership, and bounded operational alerts. Must not access plaintext or key material outside the approved runtime mechanism.
- **Key custodian:** controls recovery access to key material and verifies key availability. This role must be explicitly named before activation.
- **Recovery operator:** executes backup/restore steps under a recorded change/incident authorization. Where practical, separate from the key custodian.
- **Founder/change approver:** authorizes implementation, production activation, migration, restore promotion, and other separately gated actions.

No operator may copy secrets into tickets, chat, shell history, source control, logs, or this runbook.

## 5. Normal startup checklist

Before a future service start:
1. Confirm the approved release and exact commit; confirm the runtime Node version is at least the approved floor.
2. Confirm the configured directory is the approved local path, owned by the dedicated service identity, with restrictive permissions.
3. Confirm the path is not a network filesystem and does not overlap F-01 Audit, backups, or another service's storage.
4. Confirm only one owning process can open the database; no stale process/lock remains.
5. Confirm the required key IDs are available through the approved host secret facility. Never print or export key material for verification.
6. Confirm database integrity and supported schema version using the approved non-mutating check.
7. Confirm no migration is pending and no unsupported record type is enabled.
8. Confirm free space and backup freshness meet the approved operational thresholds.
9. Start only under a separately approved deployment procedure. If any check fails, remain stopped and fail closed; do not initialize an empty database or switch to volatile memory.

## 6. Normal operation and monitoring

Monitor only bounded, non-sensitive metadata:
- service/process state and owning PID;
- database size and filesystem free space;
- SQLite lock/IO/corruption error counts;
- schema/envelope version;
- active key IDs (identifiers only);
- last successful backup and restore-drill timestamps;
- counts of expired records and purge failures;
- bounded error categories and operation latency.

Never log record payloads, serialized plaintext, namespace/key values, tenant identifiers, raw database paths in public errors, key material, nonce/ciphertext/tag values, or customer identifiers.

A persistence error must not be converted into a missing record, successful write, or volatile fallback.

## 7. Backup procedure — future authorized operation

1. Confirm a change/backup window and the exact database identity.
2. Confirm the service's supported SQLite-consistent backup mechanism. A blind copy of an open database file is not acceptable.
3. Produce the backup in a protected staging location outside the live database directory.
4. Encrypt the backup under the approved backup protection mechanism; ensure the recovery key path is independently protected.
5. Create a manifest containing only backup timestamp, database/schema identity, integrity-check outcome, and required key IDs. Do not include record payloads or customer identifiers.
6. Verify backup integrity and decryptability using the approved procedure without exposing secrets.
7. Promote the verified backup into the seven-day daily recovery set.
8. Purge expired recovery points and expired/deleted records from retained copies according to the approved purge schedule. A backup must not reintroduce expired/deleted records into active service.
9. Record completion, result, backup identity, and operator role without secret or payload material.

If backup consistency, encryption, or verification fails, mark the backup failed and retain the last known-good recovery point. Do not label an unverified copy as recoverable.

## 8. Restore procedure — future authorized operation

Restore is a controlled recovery event, not a routine troubleshooting shortcut.

1. Obtain explicit recovery/promotion authorization and identify the target recovery point.
2. Keep the live service stopped; do not overwrite the live database as the first action.
3. Restore the selected backup to a new isolated path with restrictive permissions.
4. Verify backup identity, SQLite integrity, schema compatibility, required key IDs, and authenticated decryption.
5. Verify the approved allowlist and enforce expiry/deletion policy before any restored record can be served. Seven-day backup retention does not authorize expired data to become active again.
6. Reconcile record counts and tombstone/revision invariants; investigate any mismatch.
7. Run the approved read-only acceptance checks and document measured RPO/RTO.
8. Promote the restored path only after the recovery approver signs off; preserve the prior live copy for the approved rollback window.
9. If any check fails, do not promote. Keep the service stopped and escalate to the named recovery custodian.

## 9. Key rotation and key loss

### Rotation
- Rotation requires a separate approved change window, backup, key-custodian participation, and a tested procedure.
- Keep old keys available until all live records and retained backups no longer require them and a restore drill proves that condition.
- The current public VersionedMemoryPort CAS contract does not provide a ciphertext-only update that preserves the logical revision. Until a reviewed implementation exists, use only a separately approved exclusive maintenance procedure: stop writes, drain and close the single owning process, verify backup, run a tested offline re-encryption operation, verify every record/key ID, then reopen.
- Never emulate rotation with read followed by unconditional write. Never delete an old key merely because the active database appears re-encrypted; retained backups may still require it.

### Key unavailable or lost
- Stop/keep the Memory service unavailable. Do not generate a replacement key and do not initialize a new empty database.
- Preserve database and backups unchanged.
- Notify the named key custodian and recovery approver.
- Restore access to the original key or execute the approved recovery path. If no valid recovery copy exists, declare a data-recovery incident; do not claim successful recovery.

## 10. Expiry, deletion, and purge

- Enforce expiry when reading/serving a record; scheduled cleanup is not the security boundary.
- Do not extend expiry on read.
- Only explicitly approved record types may be renewed, and only through the approved explicit renewal operation.
- Retain CAS tombstones until the stale-writer risk is demonstrably bounded.
- Purge expired/deleted data from backups according to the seven-day recovery policy and documented purge schedule.
- If purge fails, raise an operational alert; do not silently extend retention or claim deletion is complete.

## 11. Failure triage

| Symptom | Required response |
|---|---|
| Database unavailable, locked, or I/O error | Keep Memory unavailable; inspect process ownership and bounded host diagnostics; do not use in-memory fallback |
| Disk full | Stop new writes safely; preserve database/journal; free capacity through approved host procedure; run integrity checks before restart |
| Corruption/integrity failure | Stop service; preserve original files; restore only through authorized isolated recovery |
| Missing key / unknown key ID | Fail closed; do not generate a replacement key; engage custodian |
| Authentication/tag failure | Treat as integrity/security incident; do not retry as missing or overwrite the affected record |
| Unsupported schema/envelope | Keep service stopped or record unavailable; do not auto-migrate during read/startup |
| Expiry or allowlist rejection | Deny access; do not relax policy to recover availability |
| Backup/restore verification failure | Do not promote the copy; retain last known-good recovery point |
| Commit outcome ambiguous | Return/record an explicit unknown-outcome state; do not blindly repeat the mutation. Reconcile by a versioned read and approved operation-specific evidence before any retry |

## 12. Ambiguous commit reconciliation

A storage error can occur after SQLite has committed but before the caller receives confirmation. The caller must not assume either success or failure.

Future implementation must define an explicit unknown-outcome error/result. Reconciliation must:
1. stop automatic retries for that operation;
2. perform a versioned read through the guarded boundary;
3. compare the observed revision and approved operation identity with the expected pre-commit revision and intended result;
4. classify the result as confirmed applied, confirmed not applied, or unresolved;
5. require operator escalation for unresolved outcomes.

Do not expose record contents in logs or diagnostics. Do not use a read followed by a compensating unconditional write/delete.

## 13. Restart and shutdown

- Stop accepting new Memory operations before closing the SQLite connection.
- Drain in-flight operations within a bounded, approved deadline.
- If drain or close outcome is unresolved, do not start a second owner process.
- Confirm the prior process has exited and released the exclusive lock before restart.
- On restart, re-check path ownership, permissions, key availability, integrity, schema, and backup freshness.
- Never use automatic fallback to InMemoryMemoryStore or a fresh database after a failed restart.

## 14. Incident evidence and reporting

Record:
- incident/change identifier;
- exact application commit and Node version;
- database identity and schema version;
- bounded error category and timestamps;
- operator/custodian roles;
- backup/restore identity and verification results;
- measured recovery point/time;
- whether data integrity or retention may have been affected.

Do not include secrets, raw payloads, personal/customer identifiers, namespace/key values, or unredacted filesystem details.

## 15. Approval gates

This draft is not executable until all of the following are complete:
- host secret facility and key interface selected and reviewed;
- named recovery custodian and recovery operator assigned;
- service identity and concrete local filesystem paths approved;
- backup destination and purge schedule approved;
- exact SQLite-consistent backup/restore mechanism tested;
- ambiguous-commit reconciliation contract implemented and tested;
- address pseudonymization/AAD design resolved;
- key rotation procedure proven by interruption/restart tests;
- exact-floor CI and full persistence failure matrix pass;
- separate explicit Founder authorization for WP3 implementation and later runtime activation.

**Current decision:** operational draft only. No live actions are authorized.


## 16. Address-index key and compatibility controls — revision 0.2

The persistence boundary must pseudonymize both fully scoped namespace and key before SQLite stores them. The current GuardedMemoryPort namespace contains an encoded tenant identifier; encoding does not conceal it. The proposed design uses separate HMAC-SHA-256 tokens with domain-separated, length-prefixed canonical inputs and a dedicated index key. The index key is distinct from the AES-GCM encryption key and has its own non-secret key ID, host-managed secret custody, and separately protected recovery copy. SQLite must contain only opaque tokens, never the original namespace, tenant identifier, or key. AAD binds the exact opaque row tokens, not the original identifiers.

The index key is initially stable for the database lifetime. Rotating it changes all row addresses and requires a separately designed, backup-verified, exclusive index rebuild. Do not rotate it using the ordinary encryption-key rotation procedure.

The decorator receives the JSON string already serialized by GuardedMemoryPort, encrypts those exact UTF-8 bytes, and returns that original JSON string after authenticated decryption. SQLite stores the encrypted string through its own JSON serialization layer. All six port methods must be delegated once to their matching backing-store methods; CAS must never be emulated with read-then-write.

GuardedMemoryPort exposes the stable public failure MEMORY_BACKEND_FAILED. Internal crypto/storage causes must be reduced to bounded redacted categories; do not leak the cause chain, raw identifiers, opaque tokens, key material, payloads, or database paths.

This revision remains a non-executable draft. HMAC framing/domain separation, AAD vectors, index-key recovery/rebuild, AES-GCM usage ceilings, and exact-head tests require targeted technical review. No implementation or live operation is authorized.


## 17. Cryptographic design review — revision 0.3

The focused architecture-level review is registered in `RINOVYX-STAGE4-CRYPTOGRAPHIC-DESIGN-REVIEW.md`; the technical specification is version 1.2. These requirements supersede any less-specific wording in section 16:

- The namespace token is derived from the fully scoped namespace.
- The key/address token is derived from the fully scoped namespace **and** key. Deriving it from key alone is prohibited because it leaks equality across namespaces.
- HMAC framing must be byte-exact: fixed protocol/version/domain labels, unsigned 32-bit big-endian component lengths, exact UTF-8 bytes, strict malformed-Unicode rejection, no implicit Unicode normalization, full 256-bit output, and strict canonical unpadded base64url.
- AAD must authenticate the protocol prefix, AAD/envelope versions, fixed algorithm identifier, key ID, and the exact raw 32-byte opaque namespace and key tokens used for SQLite lookup. Freeze field order and test vectors. Never include plaintext identifiers, payload, mutable timestamps, or CAS revision.
- A 96-bit random AES-GCM nonce is probabilistically unique. A process-local usage counter is not acceptable because it resets on restart. A SQLite-only counter is not acceptable unless backup restore/rollback cannot undercount prior key use. Durable, rollback-aware nonce-use accounting and numeric invocation/block ceilings remain blocking design work.
- Following backup restore, do not resume writes until key-use state is reconciled; if safe reconciliation cannot be proven, require a new encryption key before writes resume.
- The 98,304-byte envelope cap remains provisional until exact worst-case arithmetic covers both JSON serialization layers and all metadata.

The nonce-accounting design, exact cryptographic vectors, key custody/recovery assignments, and envelope-size proof are open gates. This runbook remains non-executable. No implementation or live operation is authorized.


## 18. Nonce ledger and restore safety — revision 0.4

The nonce-accounting options are documented in `../engineering/RINOVYX-STAGE4-NONCE-ACCOUNTING-DESIGN-OPTIONS.md`.

Operationally:
- Never reset or recreate a missing/corrupt per-key usage ledger.
- Reserve nonce/key-use budget durably before encryption; failed writes consume reservations.
- Stop writes when ledger state is missing, corrupt, exhausted, or ambiguous.
- Any database restore, clone, snapshot rollback, or uncertain recovery enters HOLD. Do not resume writes until a fresh encryption key/key ID is installed and the external recovery-generation gate proves the restored database has been re-authorized.
- If the host facility cannot enforce that gate outside the backup/clone rollback domain, require an external monotonic allocator; otherwise remain non-writable.
- Keep this procedure non-executable until exact transaction, host-facility, restore, and restart tests are approved.

No live recovery, key generation, key rotation, database operation, or implementation is authorized.


## 19. AES-GCM aggregate key-use ceiling — revision 0.5

For the proposed 96-bit random-IV construction, NIST SP 800-38D §8.3 limits authenticated-encryption invocations to at most 2^32 per key, aggregated across all instances using that key. This is an outer standards limit, not an operational target. A lower stop/rotation threshold and an independent cumulative-block limit must be defined and enforced before implementation.

Operators must treat key-use accounting as global to the key. Do not reuse one encryption key across independent writable clones or deployments unless one proven rollback-safe authority accounts for every invocation. Failed operations consume any reservation already made. If aggregate usage cannot be established, stop writes and keep the service in HOLD; do not reset counters or assume a restored local ledger is complete.

Reference: NIST SP 800-38D §§8 and 8.3, https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-38d.pdf

This runbook remains non-executable. No key operation or implementation is authorized.
