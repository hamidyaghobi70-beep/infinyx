# Stage 4 Backup and Restore Policy Proposal

- Document ID: INFINYX-STAGE4-BACKUP-RESTORE-001
- Status: **Proposed; not approved for implementation**
- Scope: local, self-hosted, test-only Stage 4 environment
- Parent baseline: `530aac82ddf800846966d118d38c5510e728f059`

## 1. Purpose and approval boundary

Define the decisions and acceptance criteria required before backup and restore can be implemented for the Stage 4 PostgreSQL audit/memory environment.

This is a design proposal only. It does not authorize creating backups, changing database configuration, generating or storing encryption keys, installing backup software, restoring data, modifying migrations/runtime code, or using production data.

The current constraints remain:
- PostgreSQL local/self-hosted only.
- Synthetic, non-sensitive test data only.
- Owner-held key custody; no keys or credentials in the repository, CI, logs, or backup payload manifests.
- No hosted backup destination or public network exposure is authorized.
- No production workload, production credentials, or real user/personal/financial/wallet data.

## 2. Recovery objectives must be owner-selected

Before implementation, the owner must explicitly choose:
- **RPO (Recovery Point Objective):** maximum acceptable test-data loss measured in time or completed test operations.
- **RTO (Recovery Time Objective):** maximum acceptable time to restore service to a verified usable state.
- Whether recovery is required for accidental deletion, database corruption, local disk loss, application upgrade failure, or all of these.
- Whether the goal is convenience for a disposable test environment or repeatable evidence-grade recovery.

No RPO, RTO, backup frequency, or availability promise is selected here. A backup that has never been restored is not proven recoverable.

## 3. What is in scope for backup

Create an explicit inventory before implementation. Candidate items include:
1. PostgreSQL schema and required migration/version metadata.
2. Approved synthetic test records and the minimum operational metadata required to interpret them.
3. Audit decision/outcome records and any approved D4 integrity-chain checkpoints.
4. The deletion ledger/tombstones needed to prevent expired or deleted records from returning after restore.
5. Non-secret application configuration identifiers and compatibility metadata.
6. A manifest containing backup ID, creation time, source database identity, schema/migration version, format/tool version, encryption/key reference (never key material), and integrity-check results.

Do not include:
- private keys, passwords, tokens, connection strings, or other credentials;
- production data or sensitive personal/financial information;
- transient caches, process memory, temporary files, or logs unless separately justified and explicitly approved;
- files whose contents or ownership have not been classified.

A backup manifest must not disclose secrets or sensitive payload fields.

## 4. Backup consistency and method selection

The implementation design must select a PostgreSQL backup method appropriate to the recovery objective and database size. Candidate approaches may include a logical export or a PostgreSQL physical/base backup; this proposal does not select one.

Whichever method is chosen must document:
- transaction-consistency guarantees and how a consistent database snapshot is obtained;
- required schema, role, extension, and migration metadata;
- treatment of audit records and deletion-ledger state;
- behavior if a backup is interrupted or the source database changes during capture;
- verification that the resulting artifact is complete and readable;
- compatibility between PostgreSQL major versions and restore targets.

A filesystem copy of a live database directory must not be assumed to be a valid backup. The method must follow PostgreSQL's documented consistency requirements.

## 5. Encryption and key custody

The user's initial direction is encrypted backups with owner-held key custody. Details remain open.

Before implementation, decide:
- encryption layer and approved algorithm/library;
- where encryption occurs and whether temporary plaintext artifacts can exist;
- how the owner creates, stores, accesses, rotates, and recovers the key;
- whether a separately protected recovery copy is required;
- how key loss, key compromise, and rotation affect old backup generations;
- how key access is audited without recording key material.

Required separation:
- backup artifacts and manifests must not contain the decryption key;
- repository, CI variables, source files, logs, and ordinary backup destination must not become key escrow;
- restore must fail closed when the required key is unavailable or verification fails;
- key recovery must be tested without exposing the key in test output.

Encryption at rest does not by itself prove backup integrity, safe retention, or recoverability.

## 6. Destination, access, and isolation

The currently approved environment is local/self-hosted only. The owner must choose an exact destination and its failure-domain characteristics before implementation.

The design should specify:
- filesystem/device and directory ownership;
- least-privilege read/write access for backup and restore processes;
- whether the destination is on the same physical device as the database;
- how accidental overwrite, deletion, and unauthorized access are prevented;
- whether a second offline or separately controlled copy is required;
- how destination availability and free capacity are checked.

A backup stored only on the same device as the database does not protect against loss of that device. No cloud, hosted, LAN, or public destination is authorized by this proposal.

## 7. Retention and deletion integration (D3)

Backup retention must be consistent with the approved D3 data-class retention policy. No retention period or schedule is selected here.

Important rules:
- encrypted backups remain subject to expiry and deletion policy;
- backup expiry must be recorded and processed, not silently ignored;
- deleting a live database row does not automatically remove older copies from backups;
- deletion evidence and tombstones must be minimized and must not retain the deleted payload;
- backup expiry, deletion-ledger retention, and audit-evidence retention must be reconciled so that none silently defeats another.

A restore must reconcile the restored snapshot with the authoritative deletion ledger/tombstone state before restored records become visible to application workflows. If the required ledger or its integrity cannot be verified, restore must remain quarantined and fail closed rather than serving potentially resurrected data.

The authority, location, integrity protection, and recovery path for that ledger remain unresolved.

## 8. Restore workflow and safety gates

A future restore procedure should be staged and observable:

1. Select a specific backup ID and verify its manifest and provenance.
2. Confirm the target is an isolated local recovery environment, not an active production or shared database.
3. Verify artifact integrity and obtain the required key through the approved owner-controlled process.
4. Restore into an isolated target without exposing it to application traffic.
5. Verify PostgreSQL/schema/migration compatibility and required database objects.
6. Reconcile deletion tombstones and retention expiry against the authoritative ledger.
7. Verify audit-chain continuity/checkpoints and identify any missing or unverifiable ranges.
8. Run application-level integrity checks and a minimal synthetic read/write validation, if separately approved.
9. Produce a non-sensitive restore report and obtain explicit human approval before switching any application to the restored target.

No automatic overwrite of the source database, automatic promotion, or production cutover is authorized. A failed check must leave the target isolated.

## 9. Verification, monitoring, and evidence

Each backup run should eventually produce a non-sensitive report containing:
- backup ID and policy version;
- start/end timestamps and result;
- source/schema/migration version identifiers;
- artifact size and integrity-check result;
- encryption status and key reference identifier (not the key);
- destination identifier;
- skipped items, warnings, and failure details scrubbed of secrets.

Each restore drill should record:
- selected backup ID and age;
- target isolation confirmation;
- integrity/decryption/schema checks;
- deletion-ledger reconciliation result;
- audit continuity result;
- elapsed restore and verification time;
- unresolved warnings and final human disposition.

Do not claim a backup is valid solely because a file exists or a command returned success. Do not claim secure deletion or tamper-proof storage without evidence appropriate to the underlying media and controls.

## 10. Required acceptance tests

Before implementation can be accepted, test at least:
- consistent backup while approved test transactions are active;
- interrupted backup detection and safe retry;
- artifact integrity verification and corruption rejection;
- encryption/decryption with owner-controlled key access;
- missing, wrong, rotated, or unavailable key handling;
- restore into a clean isolated local target;
- schema and migration-version compatibility checks;
- deletion tombstone replay so expired/deleted records do not reappear;
- audit record/checkpoint continuity and explicit handling of gaps;
- restore interruption and retry without damaging the source;
- no secrets or sensitive payloads in manifests, logs, and reports;
- documented RPO/RTO measurement against owner-approved targets;
- backup expiry and deletion behavior under the D3 policy.

At least one end-to-end restore drill must complete successfully before the backup mechanism is treated as operational. The drill must be repeatable and its evidence retained according to an owner-approved policy.

## 11. Owner decisions still required

1. Recovery scenarios in scope and required recovery assurance.
2. RPO and RTO.
3. Backup method: logical export, physical/base backup, or another reviewed PostgreSQL-supported approach.
4. Backup cadence and triggering conditions.
5. Exact local destination and failure-domain separation.
6. Whether a second offline/separate copy is required.
7. Encryption method, key generation, storage, recovery, and rotation.
8. Backup artifact integrity mechanism and manifest format.
9. Backup retention and expiry periods, aligned with D3.
10. Deletion-ledger/tombstone authority, integrity, and restore availability.
11. PostgreSQL version compatibility and migration/extension/role restoration policy.
12. Restore approval authority and target promotion procedure.
13. Restore-drill frequency and evidence retention.
14. Failure alerting, retry policy, and manual recovery responsibility.

## 12. Non-goals

This proposal does not:
- select numeric RPO/RTO, cadence, retention, or destination;
- generate, store, rotate, or recover any encryption key;
- create or restore any actual backup;
- modify PostgreSQL configuration, schema, migrations, adapter, runtime, or dependencies;
- resolve D3 owner decisions or implement deletion/tombstone reconciliation;
- prove process-restart recovery, physical media erasure, or production disaster recovery;
- authorize hosted services, network exposure, production data, merge, release, or deployment;
- declare Stage 4 complete or production-ready.

Implementation requires explicit owner decisions, review against the actual local storage topology and PostgreSQL version, a separately scoped implementation plan, and separate authorization.
