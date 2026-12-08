# Stage 4 owner decisions — preliminary record

Date: 2026-11-29

Status: **preliminary owner direction for design and non-sensitive local work only**.
This record is not a production approval, does not complete the Stage 4 persistence
gate, and does not authorize runtime integration, merge, release, or deployment.

## Decisions received

| Area | Owner direction | Scope and current status |
|---|---|---|
| D1 — database | PostgreSQL | Selected for local/self-hosted use only. No hosted database or paid service is authorized. Installation, patching, local access control, and operational ownership remain to be documented. |
| D2 — key custody | Owner-held key | Preliminary direction only. No key is generated, checked into the repository, placed in CI, or provisioned by this change. Key storage location, rotation cadence, recovery procedure, and loss response remain open. |
| D5 — data classification | Non-sensitive test data only | No real user, personal, financial, wallet, credential, token, or other sensitive data may be used in this phase. Namespace/key identifiers must also be treated as potentially sensitive. |
| D8 — execution target | Local machine | Local-only operation is intended. Any future listener must bind to loopback (127.0.0.1) only; no LAN or public exposure is authorized. |
| Backup direction | Encrypted backups | Direction accepted, implementation policy incomplete. No backup automation or real-data backup is authorized by this record. |

## Required details still open

### D2 — owner-held key

Before any persistent data is stored, the owner must decide:
- approved local key-storage mechanism and filesystem/OS access boundary;
- who may access the key and how access is audited;
- rotation procedure and compatibility with existing ciphertext;
- recovery and restore procedure;
- explicit acceptance that losing the only usable key can make encrypted data unrecoverable.

The key and any recovery material must never be committed to source control, issue comments,
CI variables, logs, or test fixtures.

### D3 / M10 — retention and deletion

Not decided. Specify:
- retention period for test records and audit records separately;
- whether deletion is immediate hard deletion or a staged process;
- how deletion is verified across database, audit store, and backups;
- backup expiry and treatment of data awaiting backup expiry;
- whether legal hold is explicitly out of scope for this local test phase.

No retention duration is assumed by this document.

### D4 / M11 — durable audit

Not decided. The current design proposal recommends a separate append-only,
tamper-evident audit file. Confirm:
- separate file versus same PostgreSQL instance;
- hash-chain format, genesis/checkpoint handling, and verification procedure;
- file permissions, rotation, disk-full behavior, and corruption response;
- whether audit identifiers themselves require minimization or redaction.

The PostgreSQL prototype is an isolated audit-adapter experiment; it does not by itself
implement a durable audit architecture for the MemoryPort runtime.

### D6 / M13 — versioned value envelope

Not decided. A versioned envelope from the first persisted value is recommended, but the
owner must approve:
- envelope version and required metadata;
- compatibility rules for readers and writers;
- migration and rollback behavior;
- handling of unknown future versions and corrupt records.

No existing MemoryPort value contract is changed here.

### D7 — quotas, rate limits, and deadlines

Not decided. Numeric limits must be selected and justified before persistent runtime
integration. At minimum define:
- maximum entries and total bytes per tenant;
- maximum operation rate and burst;
- maximum stored value size;
- backing-store deadline and cancellation behavior;
- same-key concurrency/write-conflict behavior;
- fail-closed behavior when a quota or rate limit is reached.

Values in earlier proposals are not treated as measured or approved limits.

### Encrypted backup policy

Not decided beyond the encryption direction. Specify:
- backup cadence and destination (local removable media or another owner-controlled target);
- encryption method and separation of backup ciphertext from key/recovery material;
- retention and secure expiry;
- restore procedure, acceptable recovery point/time objectives, and restore-test cadence;
- how a restore is verified without exposing test data or key material.

A backup is not considered usable until a restore test succeeds.

## Authorized work in this phase

Permitted:
- documentation and threat-model refinement;
- isolated PostgreSQL adapter and schema tests using disposable, non-sensitive fixtures;
- local-only tests that do not require secrets or external infrastructure;
- review of least-privilege SQL grants and failure semantics.

Not permitted:
- connecting the adapter to GuardedMemoryPort or MemoryPort;
- using real or sensitive data;
- generating, storing, or committing production keys or credentials;
- creating hosted infrastructure or public/LAN listeners;
- claiming production encryption, durability, recoverability, or compliance;
- changing the MemoryPort contract (including CAS/versioned writes, cancellation, or quota
  error semantics) without separate design approval.

## Governance

PR #84 remains Draft and unmerged. Its previously recorded CI success applies only to its
then-tested head; any new commit requires fresh exact-head CI evidence.

No merge to main, release, deployment, or Stage 5 identity/agent/tool execution is
authorized. The independent human review remains a single final-project gate, not a
per-PR recurring review.
