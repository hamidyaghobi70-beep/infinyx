# Stage 4 Test-Data Retention and Deletion Policy Proposal

- Document ID: INFINYX-STAGE4-D3-DESIGN-001
- Status: **Proposed; not approved for implementation**
- Scope: local, test-only Stage 4 data
- Parent design baseline: `2ddf0f353bc1082d5e20fb14b011848a25625efb`

## 1. Purpose and constraints

Define a reviewable policy for retaining and deleting Stage 4 test data and its derived copies. This document is a design proposal only. It does not authorize implementation, data deletion, migration, backup changes, runtime changes, or production use.

The current data classification remains synthetic, non-sensitive test data only. Do not place real user data, personal data, financial data, wallet material, credentials, production secrets, or other sensitive content in this environment.

The deployment assumption remains local/self-hosted. No hosted database, public listener, or production workload is authorized by this proposal.

## 2. Data classes

Retention must be decided independently for each class; a single global duration must not be assumed.

1. **Test payloads and memory values** — synthetic records stored for test scenarios.
2. **Operational metadata** — identifiers, state, timestamps, version markers, and non-sensitive references needed to operate or reconcile tests.
3. **Audit records** — decision and outcome events, including integrity-chain metadata where adopted.
4. **Logs and diagnostics** — application, database, test-run, and failure diagnostics.
5. **Backups and snapshots** — encrypted database backups, local copies, and any exported snapshots.
6. **Migration fixtures and test artifacts** — generated fixtures, temporary exports, test reports, and derived files.

Every class needs an owner-approved retention period, expiry trigger, deletion method, and evidence policy before implementation.

## 3. Retention clock and expiry

The owner must choose the retention start event for each class, for example creation time, test-run completion, last access, or explicit campaign closure. These choices are not interchangeable and must not be inferred by implementation.

The design must define:
- authoritative clock source and timezone handling;
- treatment of clock skew and missing timestamps;
- whether a grace period exists;
- expiry evaluation cadence;
- behavior when the expiry service is unavailable;
- whether records are eligible for read-only inspection during a grace period.

No retention duration, grace period, or purge cadence is selected here.

## 4. Deletion lifecycle

The implementation, if separately approved, should distinguish:

1. **Expiry eligibility** — a record has passed its approved retention boundary.
2. **Logical deletion** — normal application reads and mutations no longer expose the record.
3. **Physical purge** — the record and applicable derived copies are removed from active storage according to the approved policy.
4. **Verification** — a bounded, non-sensitive result records what was processed and whether errors remain.

Logical deletion is not physical erasure. PostgreSQL row deletion, MVCC cleanup, and routine vacuuming must not be represented as proof of secure physical erasure from all storage media.

Deletion must be idempotent and safely retryable. A failed or interrupted purge must remain observable and must not be reported as successful.

## 5. Scope of deletion and derived copies

A deletion workflow must inventory and account for all applicable copies, including:
- primary database rows and related records;
- local files, exports, caches, and temporary artifacts;
- logs and diagnostic output where the data was duplicated;
- derived test reports and fixtures;
- backup sets and snapshots;
- restored copies created from an earlier backup.

Referential integrity must be preserved. The design must specify whether dependent records are purged, retained in minimized form, or transformed into non-identifying references. No broad cascade behavior should be assumed without explicit schema review.

Encrypted backups remain subject to retention and deletion policy. Encryption alone does not satisfy expiry or deletion obligations.

## 6. Audit evidence and tombstones

Where audit continuity requires evidence that a record was deleted, prefer a minimal deletion event or tombstone that contains only non-sensitive identifiers/references, deletion job ID, event time, affected class, and outcome.

Do not copy the deleted payload, secrets, or sensitive fields into the tombstone. Define how tombstones interact with the D4 append-only audit proposal and how long deletion evidence itself is retained.

The policy must avoid contradictory requirements: retaining an audit event must not silently preserve the original payload. Any retained reference must be justified and minimized.

## 7. Backup and restore interaction

Backup cadence, destination, encryption/key custody, retention duration, and restore testing remain separate owner decisions.

A restore must not silently resurrect records that expired or were deleted after the backup was created. Before restored data is made available to application workflows, the restore process should reconcile it against an authoritative deletion ledger or equivalent approved evidence and reapply applicable tombstones.

The source of that ledger, its integrity protection, recovery behavior, and availability during restore are unresolved. No backup or restore implementation is authorized by this document.

## 8. Holds and exceptions

The default design assumption is no indefinite retention. If an explicit hold mechanism is required, the owner must define who may authorize it, its scope, reason, expiry/review date, and audit evidence.

No legal, compliance, or operational hold is inferred or created by this proposal. A hold must not be introduced as an undocumented bypass of normal expiry.

## 9. Deletion evidence and reporting

A future deletion report should be limited to non-sensitive operational evidence, such as:
- deletion job/run identifier;
- policy version and data class;
- start/end timestamps;
- eligible, deleted, skipped, and failed counts;
- non-sensitive record references or keyed digests where justified;
- retry status and unresolved failures.

Avoid recording raw payloads or secrets in deletion reports. Claims of secure erasure require evidence appropriate to the database, filesystem, backup medium, and platform; a successful SQL DELETE alone is insufficient.

## 10. Required tests before implementation acceptance

A future implementation should test at least:
- expiry boundary behavior, timezone handling, and clock anomalies;
- per-class policy application and missing-policy fail-closed behavior;
- logical deletion visibility and physical purge scope;
- referential integrity and dependent-record handling;
- idempotent purge, retries, and interruption/crash recovery;
- concurrent access during expiry and purge;
- absence of payload/secret leakage in tombstones, logs, and reports;
- backup restore followed by deletion-ledger/tombstone reconciliation;
- expired data not becoming visible after restore;
- audit-chain continuity and minimized deletion evidence;
- partial failures reported accurately, without false success.

## 11. Owner decisions still required

The following are intentionally unresolved:

1. Retention duration for each data class.
2. Retention start event for each class.
3. Clock source, timezone, and clock-skew tolerance.
4. Grace period and purge cadence.
5. Logical-delete visibility rules and physical-purge requirements.
6. Dependency/cascade policy for each table and artifact type.
7. Whether any explicit hold mechanism is needed and who can authorize it.
8. Backup destination, cadence, retention, and expiry handling.
9. Deletion-ledger/tombstone authority, integrity, and restore ordering.
10. Retention period for deletion evidence and audit records.
11. Required level of physical/secure-erasure assurance and what evidence can support it.
12. Interaction with D4 durable audit trail and D6 versioned value envelope.
13. Failure alerting, retry limits, and manual recovery authority.

## 12. Non-goals and approval boundary

This proposal does not:
- choose numeric retention periods or backup schedules;
- implement deletion, tombstones, retention jobs, or secure erase;
- alter PostgreSQL schema, migrations, adapter, runtime, or dependencies;
- change PR #84 or connect the adapter to GuardedMemoryPort;
- prove process-restart recovery, backup restoration, or secure deletion;
- authorize production data, hosted services, network exposure, agent/tool execution, merge, release, or deployment;
- declare Stage 4 complete or production-ready.

Implementation requires a separately scoped proposal, explicit owner decisions for the unresolved items, review of the actual storage and backup topology, and separate authorization. Until then, this document is design guidance only.
