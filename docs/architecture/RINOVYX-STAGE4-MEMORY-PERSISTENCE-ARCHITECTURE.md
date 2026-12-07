# RINOVYX — Stage 4 Memory & Persistence Architecture

- **Document ID:** `RINOVYX-ARCH-STAGE4-001`
- **Version:** 1.0
- **Status:** FOUNDER-APPROVED ARCHITECTURE — IMPLEMENTATION NOT AUTHORIZED
- **Roadmap stage:** Core Engine / Stage 4 — Memory & Persistence
- **Decision authority:** Founder
- **Document scope:** Persistent Memory architecture only

## 1. Purpose

This document records the approved architectural direction for introducing durable persistence behind the existing Memory boundary. It defines constraints and acceptance gates; it is not an implementation specification that authorizes code changes, database creation, migrations, runtime activation, merge, release, or deployment.

## 2. Architectural decisions

The following decisions have Founder approval:

1. **Storage technology:** SQLite is the selected initial persistence technology for the Memory persistence adapter.
2. **Storage location and operating model:** The database is to reside on a durable local filesystem. The initial operating model is single-process with one owning runtime process. Multi-process or distributed concurrent-writer behavior is out of scope.
3. **Memory/Audit separation:** Memory persistence must remain physically and logically separate from the F-01 durable Audit store. The SQLite selection previously made for F-01 Audit Persistence does not make that database the Memory database. Neither store may silently substitute for the other.
4. **Sensitive-data restriction:** Credentials, passwords, access or refresh tokens, private keys, raw customer content, and other sensitive customer data must not be persisted in Memory unless a separate data-classification decision and explicit allowlist are approved.
5. **Encryption and key separation:** Stored data must be protected by encryption at rest. Any network transfer involving the persistence boundary must use an appropriately protected channel. Key material must be managed separately from the database file.
6. **Lifecycle and recovery controls:** Retention, deletion, backup, restore, access control, and versioned data migration must be defined and validated before production or real-customer data is introduced.

These are architectural approvals only. They do not authorize implementation.

## 3. Component boundary and responsibilities

The persistence adapter must sit behind the established Memory abstraction (the existing `MemoryPort` boundary or its approved successor). Callers must not gain direct database access.

The adapter is responsible for:
- validating and mapping permitted Memory operations to the persistence schema;
- enforcing tenant and scope boundaries at the persistence boundary;
- rejecting malformed, unsupported, or disallowed records;
- returning explicit failures when durable storage is unavailable;
- preserving the existing guarded-access and failure semantics;
- supporting controlled schema evolution.

The adapter must not:
- become an Audit event store;
- store credentials, tokens, private keys, or unrestricted raw customer payloads;
- silently fall back to volatile in-memory storage after a persistence failure;
- expose raw database handles to Agents, Tools, or application callers;
- imply multi-process or distributed consistency guarantees.

## 4. Separation from F-01 Audit Persistence

The F-01 Audit SQLite workstream and Stage 4 Memory persistence are separate concerns.

- They must use distinct database files and independently managed lifecycle controls.
- Memory records must not be treated as Audit records.
- Audit records must not be copied into Memory as a substitute for the Audit contract.
- The append-only Audit interface and its durability requirements remain governed by the F-01 Audit contract.
- A failure in either store must not trigger fallback to the other store.
- Backup, restore, retention, access permissions, and key management must be defined independently for each store.

This document does not revise or close any F-01 readiness gate.

## 5. Security and data governance requirements

Before any real customer data is accepted, the implementation design must specify and demonstrate:

### 5.1 Data classification and minimization
- A documented classification for each persisted field.
- An explicit allowlist of permitted Memory data.
- Exclusion of secrets, authentication material, private keys, and unrestricted raw customer content.
- Data minimization and tenant-scoped access.

### 5.2 Encryption and key custody
- Encryption at rest for persisted Memory data and relevant backups.
- Protected transport wherever data crosses a process or network boundary.
- Key custody independent of the database file.
- Defined key provisioning, access, rotation, revocation, and recovery procedures.
- No embedding of encryption keys in source code, database records, or ordinary configuration committed to the repository.

### 5.3 Authorization and isolation
- Default-deny behavior for untrusted or unauthorized access.
- Tenant identity and scope must be validated on every applicable operation.
- No caller may choose or override a tenant boundary without trusted authorization.
- Access to operational files and backups must be restricted and auditable.

### 5.4 Retention and deletion
- Retention periods must be defined by data class and purpose.
- Deletion behavior must cover primary records and applicable derived copies.
- Backup expiration and deletion limitations must be documented.
- Deletion and retention behavior must be testable and observable.

### 5.5 Backup and recovery
- Backup schedule, destination, encryption, ownership, and access permissions must be specified.
- Restore procedures must be tested, including integrity checks.
- Recovery objectives and the responsible operator must be documented.
- A local fixture or unit test alone does not establish that a live host backup/restore procedure works.

## 6. Schema evolution and migration

Persisted records must use a versioned representation or envelope sufficient to identify the schema version and support controlled evolution.

Acceptance requirements:
- migrations are explicit, ordered, and repeatable where applicable;
- migration execution is controlled and never implicit during an unapproved production startup;
- migration failure is fail-safe and must not silently discard or reinterpret records;
- compatibility and rollback/recovery behavior are documented;
- migration tests use representative prior-version data.

No migration is authorized by this architecture document.

## 7. Runtime and filesystem constraints

The initial design assumes:
- one owning runtime process for the Memory database;
- a durable local filesystem with verified ownership and restrictive permissions;
- explicit handling of disk-full, I/O, corruption, lock, and unavailable-storage conditions;
- no assumption of network-filesystem safety or distributed locking.

Before implementation acceptance, the selected SQLite driver and its compatibility with the supported Node.js runtime must be verified. Filesystem durability, locking, permissions, backup consistency, and process-restart behavior must also be demonstrated on the intended host profile.

## 8. Failure behavior

Persistence failure must be explicit and fail closed for operations that require durable Memory state. The system must not claim a write succeeded unless the configured durability boundary confirms it.

The adapter must not silently:
- downgrade to volatile memory;
- skip tenant or authorization checks;
- bypass validation;
- write Memory records into the Audit store;
- report successful persistence after an uncertain or failed commit.

Recovery and reconciliation behavior for uncertain outcomes must be specified and tested before production use.

## 9. Acceptance gates

Stage 4 implementation cannot be considered complete until evidence demonstrates all applicable gates:

1. **Boundary:** All Memory persistence access passes through the approved port/adapter boundary.
2. **Tenant isolation:** Cross-tenant reads and writes are rejected in integration tests against the actual persistence adapter.
3. **Default deny:** Missing, invalid, or unauthorized identity/scope is rejected.
4. **Data allowlist:** Disallowed fields and sensitive payloads are rejected and are not persisted.
5. **Encryption:** At-rest protection and key separation are demonstrated, including backup protection.
6. **Key lifecycle:** Provisioning, rotation, revocation, and recovery procedures are tested.
7. **Retention/deletion:** Retention and deletion behavior is verified for primary data and documented backup copies.
8. **Backup/restore:** An operational backup and restore procedure is executed and integrity-checked on the intended host profile.
9. **Schema evolution:** Versioned migration and failure/recovery behavior are tested.
10. **Failure safety:** Disk, I/O, corruption, lock, and unavailable-store failures do not produce false success or volatile fallback.
11. **Audit separation:** Memory and F-01 Audit remain independent in storage, access, lifecycle, and failure handling.
12. **Runtime compatibility:** The selected SQLite implementation is verified against the supported Node.js runtime and deployment filesystem.
13. **Independent review:** The implementation and evidence receive the required technical and security review.
14. **Operational readiness:** Host ownership, permissions, backup responsibility, recovery ownership, and runbooks are approved.

Passing a subset of these gates does not establish production readiness.

## 10. Scope exclusions

The following remain outside this Stage 4 decision:
- Agent runtime activation;
- Tool execution;
- external Provider connections;
- production/customer-data activation;
- multi-process or distributed Memory persistence;
- production deployment, release, or migration execution;
- closure of F-01 or other private-alpha readiness gates.

Stage 5 identity/agent/tool-execution work remains governed by its own roadmap decisions and approvals.

## 11. Approval and authorization record

- **Architecture direction:** APPROVED by Founder.
- **Implementation authorization:** NOT GRANTED / PENDING SEPARATE EXPLICIT AUTHORIZATION.
- **Code changes:** Not authorized by this document.
- **Database creation or migration execution:** Not authorized by this document.
- **Merge, release, deployment, or runtime activation:** Not authorized by this document.
- **Production readiness:** NOT ESTABLISHED.

This document records an architectural decision and its acceptance criteria. It must not be interpreted as permission to implement or operate the design.
