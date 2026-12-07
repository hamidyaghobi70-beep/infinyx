# RINOVYX — Stage 4 Memory Data Contract & Classification Proposal

- **Document ID:** `RINOVYX-SPEC-STAGE4-WP1-001`
- **Version:** 1.0
- **Status:** FOUNDER-APPROVED POLICY DEFAULTS — INITIAL ALLOWLIST EMPTY
- **Work package:** WP1 — Data contract and classification
- **Related architecture:** `RINOVYX-ARCH-STAGE4-001`
- **Implementation authorization:** NOT GRANTED

## 1. Purpose

Define a conservative initial data contract for the existing guarded, versioned Memory boundary before any persistence changes are considered.

This proposal distinguishes:
- the per-address CAS revision already implemented by `VersionedMemoryPort`; and
- the proposed schema version inside each persisted record envelope.

They are separate concepts and must not be conflated.

## 2. Proposed initial storage policy

**Proposed default: allow only non-sensitive, system-generated operational state.**

The initial Memory payload allowlist should be restricted to:
- explicitly approved, non-sensitive application state needed to resume a bounded workflow;
- non-sensitive feature/configuration values that are not secrets and are not user/customer profiles;
- opaque application-generated references that cannot independently identify a person, account, payment instrument, or credential.

Every record type must be named in a code-reviewed allowlist. Unknown record types and unclassified payloads are rejected by default.

No unrestricted arbitrary JSON payload should be accepted merely because it is JSON-serializable.

## 3. Prohibited data

The following must be rejected from the initial Memory store:
- passwords, API keys, access/refresh tokens, session cookies, private keys, signing secrets, and encryption keys;
- authentication assertions, raw identity-provider tokens, MFA secrets, and recovery codes;
- personal data that identifies or can reasonably identify a customer or individual;
- payment card data, bank account/IBAN details, payout credentials, and financial ledger entries;
- health, biometric, special-category, or other highly sensitive personal data;
- raw customer messages, DMs, email bodies, call transcripts, uploaded files, and unrestricted conversation histories;
- raw credentials or secrets embedded in namespace, key, metadata, or payload fields;
- data whose purpose, ownership, retention period, or classification is unknown.

The initial policy must not rely on developers remembering these restrictions. It requires field-level validation against an explicit allowlist.

## 4. Proposed record envelope

The following logical envelope is proposed for each persisted record:

```json
{
  "format": "rinovyx.memory",
  "schemaVersion": 1,
  "recordType": "approved-type",
  "classification": "operational-nonsensitive",
  "createdAt": "RFC3339 timestamp",
  "updatedAt": "RFC3339 timestamp",
  "expiresAt": "RFC3339 timestamp",
  "payload": {}
}
```

Requirements:
- `format` is a fixed discriminator.
- `schemaVersion` identifies the payload schema and migration lineage.
- `recordType` must match an explicit allowlist entry.
- `classification` must be a supported classification value.
- timestamps must be valid UTC RFC3339 values.
- `expiresAt` is mandatory in the proposed initial policy.
- `payload` must satisfy the schema registered for its record type.
- tenant identity must come from the trusted guarded scope, not from caller-controlled payload fields.
- namespace and key must be opaque, non-sensitive identifiers.

The envelope version is not the SQLite per-address CAS revision. The CAS revision continues to protect concurrent updates and stale writes.

## 5. Serialization and size rules

Proposed rules:
- JSON-compatible values only;
- UTF-8 byte measurement, not JavaScript character count;
- retain the existing 64 KiB per-value guard limit as the initial upper bound unless later load/security evidence justifies a lower limit;
- reject unsupported values, circular references, invalid Unicode, and schema violations;
- define a maximum nesting depth and collection-size limits before implementation;
- do not silently coerce unsupported values into different types;
- ensure the stored envelope can be validated before it is returned to a caller.

The current implementation's JSON serialization behavior and its edge cases must be captured in contract tests before this proposal is treated as final.

## 6. Read, write, and delete semantics

- Use `VersionedMemoryPort` for operations that need to distinguish a missing record from a stored `null`.
- Use `readVersioned` followed by `writeIf` or `deleteIf` for read-modify-write flows; retry only on an explicit version conflict.
- Do not emulate compare-and-set with separate legacy `read()` and `write()` calls.
- A successful logical delete must make the payload unavailable while preserving the CAS tombstone/revision needed to reject stale writes.
- Retention cleanup must not erase a tombstone while stale writers could still present its old revision.
- Deletion from primary storage does not prove deletion from backups; backup expiry and purge procedures must be separately defined.
- Legacy `read()` returns `null` for both a missing value and a stored null value. New persisted record types should not depend on that ambiguous behavior.

## 7. Proposed retention model

**Proposed default:** every persisted record has an explicit expiry timestamp; no record is retained indefinitely by default.

Before implementation, the owner must decide:
- the maximum permitted retention window for the initial record types;
- whether any approved record type may be renewed;
- whether deletion is immediate or scheduled at expiry;
- how tombstone retention interacts with stale-write protection;
- backup retention and deletion propagation;
- whether legal hold is in scope (proposed initial answer: no).

No retention duration is approved by this proposal.

## 8. Required validation and tests

Before WP1 can be accepted:
1. Each allowed record type has a schema and named owner/purpose.
2. Prohibited fields are rejected at the guarded boundary.
3. Unknown record types and unknown classifications are denied.
4. Tenant identity cannot be supplied or overridden by payload data.
5. Namespace and key reject sensitive identifiers and secrets.
6. Envelope schema version is validated independently of CAS revision.
7. Invalid timestamps, expired records, oversized values, excessive nesting, and unsupported JSON values are rejected.
8. Stored null and missing records remain distinguishable through versioned reads.
9. Delete and expiry behavior preserve stale-write protection.
10. Backup deletion/expiry limitations are documented and tested at the operational layer.

## 9. Founder decisions required

The following choices remain proposals, not approved policy:

| Decision | Proposed default | Status |
|---|---|---|
| Initial payload scope | Non-sensitive, system-generated operational state only | APPROVED |
| Customer/personal data | Prohibited | APPROVED |
| Raw messages and conversation histories | Prohibited | APPROVED |
| Credentials, tokens, payment/bank data, health data | Prohibited | APPROVED |
| Record envelope | Version 1 with type, classification, timestamps, expiry, payload | APPROVED 2026-12-07 |
| Expiry | Mandatory per record | APPROVED 2026-12-07 |
| Maximum retention | 7-day default TTL; 30-day maximum TTL | APPROVED 2026-12-07 |
| Schema nesting/collection limits | Explicit bounded limits before implementation | TECHNICAL SPECIFICATION PENDING |

## 10. Governance

- This document is a proposal, not a production data policy.
- Founder approved the initial non-sensitive operational-state scope and the prohibited-data categories recorded in the decision section below. The exact record-type allowlist and retention schedule remain pending.
- No source code, schema, database, or runtime configuration is changed by this proposal.
- No real customer data may be introduced under this proposal.
- Implementation authorization remains **NOT GRANTED**.
- Merge, release, deployment, and runtime activation remain **HOLD**.


## 11. Founder decision record — 2026-12-07

**Decision: APPROVED (policy boundary only).** The Founder approves an initial Memory policy limited to explicitly allowlisted, non-sensitive, system-generated operational state. The following are prohibited: personal/customer-identifying data; raw customer messages, DMs, emails, transcripts, uploads, and unrestricted conversation histories; passwords, API keys, access/refresh tokens, sessions, private/signing/encryption keys, authentication assertions, MFA secrets and recovery codes; bank, payment, payout, and financial records; health, biometric, and special-category personal data; and any unknown or unclassified data. Unknown record types and unclassified payloads must be rejected by default.

This decision does not approve any particular record type: the initial allowlist is intentionally empty. Envelope v1, mandatory expiry, default TTL 7 days, maximum TTL 30 days, per-type shorter TTL, explicit-only renewal, no implicit refresh-on-read, and tombstone retention until stale-writer risk is bounded are approved. Seven daily encrypted recovery points are approved as the backup planning baseline; expired/deleted data must age out under a documented purge schedule and expiry must be re-enforced after restore. Bounded schema depth/collection limits remain technical specification work. Implementation authorization remains **NOT GRANTED**.


## 12. Founder decision update — 2026-12-07

**APPROVED:** The initial application-record allowlist is intentionally empty. No generic or concrete application record type is approved for persistence. Future record types require a separate explicit Founder approval and a complete named schema/admission record. The logical envelope v1 fields are approved: format, schemaVersion, recordType, classification, createdAt, updatedAt, expiresAt, payload. Expiry is mandatory. Default TTL is 7 days; maximum TTL is 30 days; shorter per-type TTL is permitted; renewal is allowed only by explicit per-type policy; implicit refresh-on-read is prohibited. Tombstones must remain until stale-writer risk is bounded. Backup retention is seven daily encrypted recovery points, with expired/deleted data purged under a documented schedule; restored records must have expiry re-enforced before being served.

The existing prohibited-data boundary remains in force. This approval does not authorize implementation, database creation, migration, or runtime activation.
