# RINOVYX — Stage 4 Persistence Security Design

- **Document ID:** `RINOVYX-DESIGN-STAGE4-WP2-001`
- **Version:** 1.0
- **Status:** FOUNDER-APPROVED DESIGN DEFAULTS — CONCRETE OPERATIONAL IDENTIFIERS PENDING
- **Work package:** WP2 — Persistence and security design
- **Baseline implementation:** `integration/infinyx-core-runtime-v1` at `c7e029b0916ec178ec636fb0efcb8ff5720bc327`
- **Implementation authorization:** NOT GRANTED

## 1. Purpose and boundary

This document translates the Founder-approved Stage 4 architecture and the WP0 repository findings into a security design for the existing SQLite Memory adapter.

It is a design artifact only. It does not authorize code changes, dependency installation, key generation, database creation, migration execution, runtime activation, merge, release, or deployment.

The design applies only to Memory persistence. The F-01 Audit store remains a physically and logically separate system with its own file, access policy, key lifecycle, backup, retention, and recovery procedures.

## 2. Existing implementation constraints

The reviewed adapter:
- uses Node's built-in `node:sqlite` `DatabaseSync`;
- stores JSON plaintext in a file-backed SQLite database;
- creates the parent directory recursively;
- uses DELETE journal mode, FULL synchronous mode, EXCLUSIVE locking, and a 5-second busy timeout;
- provides atomic CAS operations and retained per-address revision tombstones;
- does not itself enforce restrictive filesystem permissions, encryption, key management, retention, backup, or restore;
- is not connected to the current server composition root.

The existing `MemoryPort` signatures must remain unchanged for this workstream. `VersionedMemoryPort` remains an opt-in extension. Schema versioning belongs inside the stored envelope and must not be confused with the CAS revision.

## 3. Proposed protected-record format

Use an authenticated-encryption envelope around the canonical serialized record. The logical plaintext record remains the WP1 envelope:

- format discriminator;
- schema version;
- approved record type;
- approved classification;
- creation/update/expiry timestamps;
- payload.

The SQLite row should contain only the minimum routing metadata required for lookup and CAS plus the encrypted envelope:
- namespace and key as opaque, non-sensitive addressing values;
- CAS revision and presence/tombstone state;
- envelope format/version identifier;
- encryption key identifier;
- nonce/IV;
- ciphertext;
- authentication tag.

Do not duplicate plaintext payload fields into searchable columns. Do not persist a tenant name, email, phone number, customer ID, or other identifying attribute in namespace/key. Tenant scoping must be enforced by the trusted guarded boundary and its addressing rules.

The exact table shape and migration are implementation details to be finalized only after WP1 acceptance and a separately authorized implementation specification.

## 4. Encryption design

**Proposed baseline:** application-level authenticated encryption using a vetted Node.js cryptographic primitive (for example, AES-256-GCM via the built-in `node:crypto` module), with a unique cryptographically random nonce for every encryption under a given key.

Requirements:
1. Encryption occurs before bytes are passed to SQLite; plaintext payloads must not be written to the database.
2. Decryption and authentication-tag verification occur before JSON parsing and before returning a value to the guarded boundary.
3. Authentication failure, unknown key ID, malformed nonce/tag, or unsupported envelope version fails closed. No plaintext fallback is permitted.
4. Nonces must be generated using a cryptographically secure random source and must never be reused with the same key.
5. Authenticated additional data (AAD) should bind ciphertext to stable record context such as envelope format, schema version, and opaque namespace/key. Any AAD design must avoid including mutable values that would break legitimate updates or key rotation.
6. Encryption errors must not be converted into missing-record results.
7. Error messages and logs must not include plaintext, keys, nonce/ciphertext material, or serialized payloads.

Algorithm choice, key length, nonce/tag sizes, and cryptographic module behavior must be confirmed against the supported Node.js floor during WP2 review and tested before implementation.

## 5. Key custody and lifecycle

The database file and its encryption key must never be stored together as the sole recoverable copy.

Proposed separation:
- database file: durable local filesystem under a dedicated service-owned directory;
- active key: supplied by an independently protected host secret facility or deployment secret mechanism;
- key identifier: non-secret identifier stored with each encrypted record;
- backup: encrypted database backup plus a separately protected recovery path for the corresponding key material.

Key lifecycle requirements:
- key generation occurs outside the database adapter through an approved secure mechanism;
- keys are never committed to source control, written to logs, embedded in config files, or stored beside the database;
- access is limited to the owning runtime identity;
- rotation supports old-key reads during a bounded transition and re-encryption to the active key;
- revocation of a key without a valid replacement/recovery copy is treated as data loss, not as successful rotation;
- key loss must produce an explicit unavailable/recovery state, never silent creation of a new empty store;
- recovery and restore must verify that the required key IDs are available before switching traffic to the restored database.

The specific secret provider and recovery custodian are undecided. No cloud provider or paid service is assumed.

## 6. Filesystem and SQLite controls

Before runtime activation, define and verify:
- a dedicated directory owned by the service account;
- restrictive directory and file permissions (no group/world access unless explicitly justified);
- protection of database, journal, temporary, backup, and restored files;
- adequate free-space monitoring and disk-full behavior;
- startup refusal when the configured path resolves to an unexpected location or overlaps the F-01 Audit path;
- one owning process, consistent with the existing exclusive-lock design;
- controlled shutdown and explicit close of the SQLite connection;
- no fallback to `:memory:` or the in-memory reference store on persistence failure.

The current adapter's recursive directory creation does not prove that the resulting permissions are sufficiently restrictive. This must be addressed explicitly rather than assumed.

## 7. Backup, restore, and recovery

Backups must be created using a SQLite-consistent mechanism; copying an open database file without accounting for journal state is not an accepted procedure.

Proposed controls:
- backup destination separate from the live database directory;
- encrypted backup at rest and access limited to authorized operators;
- backup manifest records timestamp, database identity, schema version, integrity-check result, and required key IDs, but no customer payload;
- restore into a new isolated path, never overwrite the live file as the first step;
- verify SQLite integrity, schema compatibility, key availability, and authenticated decryption before promotion;
- document recovery point objective and recovery time objective before production;
- test corruption, missing key, wrong key, disk full, interrupted backup, and interrupted restore;
- define backup expiry and secure deletion, including all retained copies.

Backup retention is approved as seven daily encrypted recovery points. RPO 24 hours and RTO 4 hours are approved planning targets only, not verified operational guarantees. The named recovery custodian and concrete operator role remain pending assignment.

## 8. Retention and deletion

The Founder approved mandatory expiry, a 7-day default TTL, a 30-day maximum TTL, and explicit-only per-type renewal. No implicit refresh-on-read is allowed. The initial record allowlist remains empty.

Design requirements:
- expired records must not be returned as valid application data;
- cleanup must be bounded and observable;
- logical deletion must preserve CAS tombstone semantics long enough to prevent stale writes;
- physical purge must not remove a tombstone while a stale writer could still recreate the prior value;
- deletion from the live database does not imply deletion from backups;
- backup expiry/purge must be coordinated with the retention policy;
- cleanup failures must be surfaced as operational failures and must not silently extend retention indefinitely.

No legal-hold policy is approved. Any future record type requiring an exception must receive a separate explicit decision.

## 9. Schema migration

Schema version is independent from per-address CAS revision.

Proposed migration controls:
1. Every persisted envelope has an explicit schema version.
2. Migrations are ordered, deterministic, and version-to-version.
3. Migration code validates the source envelope before transformation and validates the result after transformation.
4. Migrations are never run implicitly by ordinary reads.
5. Before migration, create and verify a recoverable backup and confirm all required keys are available.
6. Migration runs under an exclusive maintenance state with application writes disabled.
7. A failed migration leaves the original database recoverable and does not mark the new version active.
8. Migration results are counted and reconciled; no record may be silently dropped or partially converted.
9. Rollback is a restore operation from a verified backup unless a specific reverse migration has been proven safe.
10. Migration code and test fixtures must cover old schema, current schema, malformed records, unknown versions, interrupted runs, and encryption-key rotation interactions.

The existing CAS revision must remain monotonic across logical writes/deletes and must not be reset or reused by a schema migration.

## 10. Failure semantics and observability

The adapter must fail closed for:
- unavailable database;
- locked database after the configured bounded wait;
- disk-full or I/O errors;
- malformed or unsupported record envelope;
- decryption/authentication failure;
- missing/invalid key;
- migration failure;
- expired or prohibited record.

A persistence error must not be mapped to `null`, `not found`, or a successful write. No automatic fallback to volatile memory is allowed.

Operational telemetry may include bounded error categories, latency, record counts, database size, free space, schema version, and key IDs. It must not include payloads, plaintext, raw identifiers, credentials, or cryptographic key material.

## 11. Required security and recovery verification

Before any implementation can be accepted:
- prove encryption at rest by inspecting database bytes and testing authenticated decryption;
- prove nonce uniqueness handling and authentication failure behavior;
- prove wrong/missing key fails closed;
- prove no plaintext payload is emitted to logs or error messages;
- verify file/directory permissions and journal/backup permissions;
- test CAS and guarded policy behavior with encrypted payloads;
- test stored-null versus missing semantics through versioned reads;
- test key rotation with interruption and recovery;
- test backup/restore with matching keys and schema;
- test expiry, deletion, tombstone retention, and stale-writer rejection;
- test disk-full, I/O failure, lock timeout, corruption, and process restart;
- test the declared minimum supported Node.js version, not only the latest Node 22 patch.

## 12. Decisions still required

| Decision | Current status |
|---|---|
| WP1 prohibited-data policy | FOUNDER APPROVED 2026-12-07; initial record allowlist intentionally empty |
| Retention defaults | FOUNDER APPROVED: mandatory expiry, 7-day default TTL, 30-day maximum; exact per-type schemas remain future decisions |
| Supported Node.js minimum | FOUNDER APPROVED TARGET: 22.13.0 or later, exact-floor CI required |
| Key custody policy | FOUNDER APPROVED: host-managed secret injection and separately protected recovery copy; concrete provider/custodian assignment pending |
| Backup/RPO/RTO defaults | FOUNDER APPROVED: seven daily encrypted copies; RPO 24h / RTO 4h planning targets, unverified |
| Filesystem ownership policy | FOUNDER APPROVED: dedicated service-owned local path, restrictive permissions, single process; concrete path/service identity pending |
| Migration maintenance window and operator procedure | Operations design pending |

## 13. Governance and next step

The Founder approved the WP1/WP2 policy and default package on 2026-12-07. The initial record allowlist is intentionally empty; no record type is currently approved for persistence. WP2 design defaults are approved; the detailed technical implementation specification and concrete operational identifiers remain to be completed.

The next safe step is a bounded decision review of WP1 and the operational ownership items. After decisions are recorded, WP2 can be finalized and converted into an implementation specification.

No code, dependency, database, key, migration, or runtime configuration was changed. No implementation authorization is granted. Merge, release, deployment, and runtime activation remain HOLD.


## 14. Founder policy alignment — 2026-12-07

The WP1 policy boundary is approved: only explicitly allowlisted, non-sensitive, system-generated operational state may be considered for initial Memory persistence. Personal/customer data, raw messages and conversation histories, credentials/tokens/sessions/authentication and MFA secrets, bank/payment/financial records, health/biometric/special-category data, and unknown or unclassified data are prohibited. The adapter must reject unknown record types and classifications by default. This approval does not constitute implementation authorization.


## 15. Founder decision update — 2026-12-07

**APPROVED DESIGN DEFAULTS:** Node.js 22.13.0 or later is the minimum target for built-in node:sqlite without the 22.12 experimental startup flag; CI must test the exact minimum. The Node 22 SQLite API experimental stability status must remain documented. Encryption keys are supplied at runtime through a host-managed secret facility, never stored in source control, the database, or beside it. Key IDs, staged rotation, a separately protected recovery copy, and fail-closed behavior on key loss are required. Seven daily SQLite-consistent encrypted backups are approved. RPO 24 hours and RTO 4 hours are planning targets only and require measured restore drills. A dedicated service-owned local filesystem, restrictive permissions, and a single owning process are approved; Memory remains separate from F-01 Audit. Expired/deleted data must be purged from recovery copies under a documented schedule, and restore must re-enforce expiry before serving records.

The concrete secret facility, named recovery custodian, service account, and filesystem path remain pending operational assignment. This is not implementation authorization. No code, key, database, migration, or runtime configuration may be changed under this approval alone.
