# RINOVYX — Stage 4 Founder Decision Brief

- **Document ID:** `RINOVYX-DECISIONS-STAGE4-001`
- **Version:** 1.0
- **Status:** FOUNDER DECISIONS RECORDED — OPERATIONAL IDENTIFIERS PENDING
- **Date:** 2026-12-07
- **Related work:** WP1 data contract; WP2 persistence security design
- **Implementation authorization:** NOT GRANTED

## 1. Decisions already recorded

The Founder approved the initial Memory policy boundary on 2026-12-07:
- only explicitly allowlisted, non-sensitive, system-generated operational state may be considered;
- personal/customer-identifying data, raw messages/conversations, credentials/tokens/sessions, authentication/MFA secrets, bank/payment/financial records, health/biometric/special-category data, and unknown/unclassified data are prohibited;
- unknown record types and classifications are rejected by default.

This does not approve any concrete record type until it has a named owner, purpose, schema, and explicit allowlist entry.

## 2. Remaining decisions and recommended defaults

The following are recommendations for Founder review, not approved policy.

| Decision | Recommended default | Reason / constraint | Status |
|---|---|---|---|
| Initial record allowlist | Start empty; add only named, reviewed operational record types one at a time | Prevents accidental broad JSON persistence | APPROVED |
| Record envelope | Version 1; fixed format, schemaVersion, recordType, classification, timestamps, expiry, payload | Separates schema evolution from CAS revision | APPROVED |
| Expiry | Mandatory for every record; no indefinite records | Bounds retained operational state | APPROVED |
| Initial TTL | 7 days by default; workflow-specific shorter TTL allowed; renewal only by explicit record-type policy; no implicit refresh-on-read | Conservative bounded retention | APPROVED |
| Maximum TTL | 30 days for initial release; longer retention requires a new Founder decision | Limits exposure and stale data | APPROVED |
| Key custody | Key supplied at runtime from a host-protected secret facility; never stored in repository or beside database | Keeps key separate from encrypted data without assuming a cloud vendor | APPROVED POLICY; PROVIDER PENDING |
| Recovery copy | Separately protected recovery copy, with named custodian and documented access procedure | Avoids silent permanent data loss while preventing co-location with DB | APPROVED POLICY; CUSTODIAN PENDING |
| Rotation | Support key IDs and controlled re-encryption; no automatic destructive rotation | Prevents unreadable records during key change | APPROVED |
| Backup | SQLite-consistent encrypted backups to a separate protected location | A raw copy of an open DB is not sufficient | APPROVED |
| Backup retention | 7 daily recovery points initially, with verified purge after expiry | Small bounded recovery window; capacity and restore test required | APPROVED |
| Recovery objectives | Initial planning targets: RPO ≤ 24 hours, RTO ≤ 4 hours | Targets are not claims until measured in restore drills | APPROVED — UNVERIFIED TARGETS |
| Tombstones | Retain until stale-writer risk is bounded by the versioning/worker model; do not time-purge by guess | Premature purge can permit stale writes | APPROVED |
| Runtime compatibility | Raise minimum to Node 22.13.0 or later and test that exact floor; retain experimental-stability risk disclosure | Node 22.12.0 requires the experimental SQLite flag; 22.13.0 is unflagged | APPROVED TARGET — EXACT-FLOOR CI REQUIRED |
| Filesystem ownership | Dedicated service-owned directory, restrictive permissions, no overlap with F-01 Audit | Enforces separation and least privilege | APPROVED POLICY; PATH/IDENTITY PENDING |

## 3. Record allowlist admission rule

No generic `object`, `state`, `context`, `profile`, or arbitrary JSON record type is approved.

A candidate record type may be admitted only when its specification contains:
1. stable record-type name and owning module;
2. single operational purpose and lifecycle;
3. exact field-level schema and classification;
4. proof that it contains no direct or indirect customer identifier, secret, credential, financial data, or raw user content;
5. maximum serialized size and bounded collection/depth limits;
6. mandatory expiry and deletion behavior;
7. tenant scope derived only from trusted guarded context;
8. tests for rejection of unknown fields, wrong classification, expired data, and cross-tenant access.

Until these conditions are met, the allowlist remains empty and persistence of application records must remain disabled.

## 4. Operational safety constraints

- Memory and F-01 Audit remain separate databases, paths, permissions, backup policies, and lifecycles.
- No key is generated, provisioned, or stored as part of this decision brief.
- No database, migration, runtime wiring, or source-code change is authorized.
- No Agent, Tool, or Provider is activated.
- Backup and recovery targets must be proven by an isolated restore exercise before any release consideration.
- Failure to decrypt, missing key, invalid schema, disk-full, I/O failure, or unavailable storage must fail closed; no in-memory fallback.

## 5. Founder decision record

Only the policy boundary in section 1 is approved.

The Founder approved the decision package on 2026-12-07. The empty initial allowlist, envelope v1, mandatory expiry, 7-day default TTL, 30-day maximum TTL, renewal restrictions, Node.js 22.13.0 minimum target with exact-floor CI, host-managed secret injection, separately protected recovery copy, staged key rotation, seven daily encrypted recovery points, RPO 24h / RTO 4h planning targets, tombstone retention rule, and dedicated service-owned single-process filesystem are APPROVED as policy/design defaults. RPO/RTO remain unverified targets, not operational guarantees. The concrete secret facility, named recovery custodian, service identity, and filesystem path remain to be assigned before implementation.

## 6. Next bounded action

After the Founder resolves the remaining policy/operational defaults, update WP1 and WP2 once, perform one focused consistency check against the existing contracts, and prepare the WP3 implementation authorization request. Do not start implementation without that separate authorization.


## 7. Founder approval record — 2026-12-07

**Decision: APPROVED — WP1/WP2 default package.** The initial allowlist is intentionally empty. No record type is approved for persistence. Future record types require individual explicit approval and schema validation. The operational owner/provider identifiers remain pending. This approval does not grant WP3 implementation authorization, nor authorize source edits, key provisioning, database creation, migrations, runtime wiring, merge, release, or deployment.


## 8. Technical specification status — 2026-12-07

The provider-neutral technical specification is recorded at `docs/engineering/RINOVYX-STAGE4-MEMORY-PERSISTENCE-TECHNICAL-SPEC.md`. Proposed technical bounds and exact envelope/provider/backup procedures remain subject to focused technical review. WP3 implementation authorization remains NOT GRANTED.
