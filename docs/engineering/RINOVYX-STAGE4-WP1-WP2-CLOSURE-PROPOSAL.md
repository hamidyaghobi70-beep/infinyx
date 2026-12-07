# RINOVYX — Stage 4 WP1/WP2 Closure Proposal

- **Document ID:** `RINOVYX-PROPOSAL-STAGE4-WP1-WP2-CLOSE-001`
- **Version:** 1.0
- **Status:** FOUNDER-APPROVED DECISION PACKAGE — OPERATIONAL IDENTIFIERS PENDING
- **Date:** 2026-12-07
- **Scope:** Close remaining data-contract and persistence-security decisions
- **Implementation authorization:** NOT GRANTED

## 1. Purpose

This proposal consolidates the remaining WP1/WP2 decisions into one bounded Founder decision. It does not change application code, create a database or key, run migrations, wire runtime components, or authorize implementation.

## 2. WP1 — Initial record allowlist

**Recommendation: keep the initial application-record allowlist empty.**

The approved policy boundary permits only explicitly allowlisted, non-sensitive, system-generated operational state. It does not require that any record type be persisted at launch.

No current Stage 4 evidence establishes a concrete operational record whose durable persistence is essential. Therefore:
- do not admit generic state, context, profile, conversation, customer, order, payment, or session records;
- retain the adapter as an inactive capability until a named use case is approved;
- admit a future record type only through a separate schema entry specifying owner, purpose, exact fields, classification, tenant scope, size/depth limits, expiry, deletion, and rejection tests.

This avoids creating data-retention obligations before a real requirement exists. The empty allowlist is a deliberate safe initial state, not a missing implementation.

## 3. WP1 — Envelope, expiry and retention

| Decision | Recommendation | Status |
|---|---|---|
| Logical record envelope | Fixed v1 envelope: format, schemaVersion, recordType, classification, createdAt, updatedAt, expiresAt, payload | APPROVED 2026-12-07 |
| Expiry | Mandatory for every future record | APPROVED 2026-12-07 |
| Default TTL | 7 days; shorter per record type where appropriate | APPROVED 2026-12-07 |
| Maximum TTL | 30 days; longer requires a new explicit decision | APPROVED 2026-12-07 |
| Renewal | Only where the record-type policy explicitly permits it; no implicit refresh-on-read | APPROVED 2026-12-07 |
| Tombstones | Retain until stale-writer risk is technically bounded; do not time-purge by arbitrary default | APPROVED 2026-12-07 |
| Backup copy expiry | A deleted/expired record must age out of recovery copies under a documented backup-purge schedule; restore must re-apply expiry before serving data | APPROVED 2026-12-07 |

The envelope schema version remains distinct from SQLite CAS revision and encryption-envelope version. Expiry is enforced at the guarded persistence boundary, not merely by a background cleanup task.

## 4. WP2 — Runtime compatibility

**Founder-approved target: set the supported Node.js floor to 22.13.0 or later**, and add an exact-floor CI job in addition to the moving Node 22 job.

Reason: the existing built-in `node:sqlite` implementation requires the experimental flag on Node 22.12.0; it became available without that flag from Node 22.13.0. The SQLite API remains experimental in the Node 22 line, so the project must explicitly accept and document that stability status.

This is a proposed engineering policy change only. It does not edit `package.json`, `.nvmrc`, workflows, or runtime launch configuration.

## 5. WP2 — Key custody and recovery

**Founder-approved policy: host-managed secret injection, not repository or database storage.**

- The runtime obtains the active encryption key from a secret facility controlled by the host/operator.
- The application must not print, log, serialize, or expose key material through diagnostics.
- The database stores only a non-secret key identifier with the authenticated ciphertext envelope.
- A separately protected recovery copy is held under an explicitly named operational custodian and access procedure.
- Rotation is staged: provision new key, verify availability, re-encrypt in a controlled maintenance operation, verify records, then retire the old key only after recovery validation.
- Loss of all usable keys means encrypted data is unavailable; there is no plaintext or in-memory fallback.

No specific vendor, cloud KMS, secret manager, key, or custodian is selected by this proposal. The exact host facility and accountable role must be named before implementation.

## 6. WP2 — Backup and recovery targets

| Decision | Recommendation | Status |
|---|---|---|
| Backup form | SQLite-consistent backup, encrypted before leaving the protected host boundary | APPROVED 2026-12-07 |
| Destination | Separate protected location and access boundary from the live database | APPROVED 2026-12-07 |
| Recovery points | 7 daily copies initially | APPROVED 2026-12-07 |
| RPO target | At most 24 hours | APPROVED PLANNING TARGET — UNVERIFIED |
| RTO target | At most 4 hours | APPROVED PLANNING TARGET — UNVERIFIED |
| Restore gate | Isolated restore, integrity check, schema check, key-availability check, and expiry enforcement | REQUIRED DESIGN GATE |
| Purge | Expired recovery points and deleted data purged according to a documented schedule; deletion limitations disclosed | PROPOSED |

RPO/RTO are planning targets only. They are not operational claims until measured in restore drills on the intended host profile.

## 7. WP2 — Filesystem and process ownership

**Recommendation: dedicated service-owned local directory, single process, restrictive permissions.**

- One runtime process owns the Memory database.
- The database, journal, temporary files, and backups have restrictive service-only permissions.
- Memory files and backups do not share the F-01 Audit database path or lifecycle.
- Network filesystems and multi-process writers remain unsupported.
- Disk-full, I/O, lock, corruption, missing-key, and decrypt failures fail closed.
- The service identity and directory owner/group must be explicitly identified in deployment documentation before implementation acceptance.

## 8. Decision register

The following policy defaults were approved by the Founder on 2026-12-07; concrete operational identifiers and technical implementation details remain open:

1. Empty initial record allowlist — APPROVED; no record type admitted.
2. Envelope v1 and mandatory expiry — APPROVED.
3. Default TTL 7 days, maximum TTL 30 days, and renewal restrictions — APPROVED.
4. Node.js minimum 22.13.0 with exact-floor CI — APPROVED TARGET.
5. Host-managed key injection and separately held recovery copy — APPROVED POLICY; named custodian/provider still required.
6. Seven daily encrypted recovery points — APPROVED.
7. RPO 24 hours and RTO 4 hours — APPROVED UNVERIFIED TARGETS.
8. Dedicated service-owned filesystem and single-process ownership — APPROVED POLICY; concrete identity/path pending.

The already-approved prohibited-data policy boundary is unchanged.

## 9. Exit criteria for WP1/WP2

WP1/WP2 may be marked design-complete only after:
- the approved policy defaults are consistently reflected in all design documents;
- the exact record allowlist remains empty or contains only individually approved schema entries;
- key provider/custodian and filesystem service identity are named;
- retention and backup deletion semantics are internally consistent;
- the implementation plan and security design are updated to the same decisions;
- one focused contract-consistency review passes.

Even then, WP3 requires a separate explicit implementation authorization.

## 10. Founder decision record — 2026-12-07

**Decision: APPROVED.** The Founder approves the decision package in sections 2–7, with the following interpretation:
- Initial application-record allowlist remains empty; each future record type requires its own explicit approval and schema.
- Logical envelope v1, mandatory expiry, default TTL 7 days, maximum TTL 30 days, and no implicit refresh-on-read are approved.
- Node.js minimum 22.13.0 or later and an exact-floor CI job are approved as the target compatibility policy; source/workflow changes still require a separate implementation authorization.
- Host-managed secret injection, key identifiers, staged rotation, separately protected recovery copy, and fail-closed key-loss behavior are approved as architecture policy. The concrete secret facility and named recovery custodian remain to be assigned before implementation.
- Seven daily encrypted recovery points and RPO 24h / RTO 4h are approved as planning targets only; they are not proven operational capabilities.
- Dedicated service-owned local filesystem, restrictive permissions, single-process ownership, and strict separation from F-01 Audit are approved. The concrete service identity/path remains to be specified before implementation.
- Backup expiry/purge must respect record expiry and deletion; restore must re-enforce expiry before data is served. Tombstones remain until stale-writer risk is bounded.

This decision closes the Founder policy/default choices in this package. It does not name a vendor, create a key, select a specific host secret product, assign an individual custodian, or define the concrete service account. Those operational identifiers remain prerequisites to implementation readiness.

## 11. Non-authorizations

This proposal does not authorize source changes, dependency changes, key generation/provisioning, database creation, migrations, runtime wiring, real-data ingestion, Agent/Tool/Provider activation, PR creation for implementation, merge, release, or deployment.


## 12. Technical specification

A provider-neutral technical specification was drafted at [RINOVYX-STAGE4-MEMORY-PERSISTENCE-TECHNICAL-SPEC.md](RINOVYX-STAGE4-MEMORY-PERSISTENCE-TECHNICAL-SPEC.md). Its exact JSON bounds, envelope/AAD encoding, key-provider interface, backup procedure, expiry enforcement, and ambiguous-commit reconciliation remain technical review items. WP3 remains separately gated.
