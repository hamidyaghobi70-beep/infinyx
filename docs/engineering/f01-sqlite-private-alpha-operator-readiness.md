# F-01 SQLite Private Alpha Operator Readiness

**Status: ARCHITECTURE DRAFT — NOT APPROVED**  
**Scope:** Local, single-owning-process Private Alpha candidate  
**Storage:** Dedicated file-backed SQLite Audit database  
**Runtime integration:** Not implemented; separately unauthorized  
**Release status:** F-01 OPEN / NOT PROVEN

This checklist makes the operational decisions and evidence gaps explicit. It does not choose retention periods, backup schedules, recovery objectives, operator identities, or filesystem permissions on behalf of the Founder.

## 1. Required deployment profile (all currently OPEN)

| Control | Required decision/evidence | Current status |
|---|---|---|
| Database path | Absolute path on a persistent local filesystem; identify volume and mount lifecycle | OPEN |
| Owner identity | Named OS/service identity that owns the DB and parent directory | OPEN |
| Permissions | Least-privilege file and directory permissions; verify on each supported OS | OPEN |
| Filesystem | Confirm supported local filesystem; reject ephemeral/network/shared multi-host storage | OPEN |
| Free space | Define minimum free-space alert threshold and monitoring owner | OPEN |
| Node/SQLite | Pin supported Node release and capture runtime SQLite version in evidence | OPEN |
| Backup | Select schedule, destination, encryption/access policy, and consistency-safe method | OPEN |
| Restore | Name recovery owner; define restore verification and recovery acceptance criteria | OPEN |
| Retention | Founder-approved duration, legal/product constraints, and deletion authorization | OPEN |
| Access | Define who may read Audit records and how access is logged/reviewed | OPEN |
| Incident response | Define owner and escalation for unavailable, locked, corrupt, or full storage | OPEN |

No default values are implied. Do not accumulate Private Alpha Audit data until the required operator profile is approved.

## 2. Required verification evidence

Each evidence item must record exact commit SHA, OS, Node version, SQLite version, command, fixture/setup, outcome, and artifact/log reference.

- [ ] Database file and parent directory are created with the approved owner and permissions.
- [ ] Runtime startup behavior is tested against missing, read-only, and unavailable storage after Runtime integration is separately authorized.
- [ ] Disk-full or deterministic write-failure fixture proves no success receipt and no memory fallback.
- [ ] Backup uses a SQLite-consistent mechanism; copying a live database file without a consistency guarantee is not accepted.
- [ ] Restore is performed into an isolated location; SQLite integrity check and expected event IDs/count/content are verified.
- [ ] Retention is tested only after an authorized retention policy and maintenance mechanism exist; the append-only runtime port must not expose deletion.
- [ ] Access review demonstrates only approved operator identities can read the database and backups.
- [ ] Recovery owner demonstrates the documented restore procedure and records measured recovery results.

## 3. Safety constraints

- The adapter stores plaintext. No encryption-at-rest or key-management guarantee is claimed.
- Local SQLite does not provide tamper-proof storage against a privileged host or process owner.
- One owning process only. No multi-process, multi-host, or shared-volume guarantee.
- synchronous=FULL and a successful commit receipt do not replace backups or restore testing.
- Do not use an in-memory fallback when the durable store is unavailable.
- A post-side-effect audit outcome failure must not trigger automatic handler replay.
- No operational readiness claim until this profile is approved and evidence is independently reviewed.

## 4. Founder decisions required before operational acceptance

1. Approve the target Private Alpha host/filesystem and service identity.
2. Approve the backup cadence, destination, access protection, and recovery owner.
3. Approve retention duration and the authorized deletion/maintenance process.
4. Approve data access roles and incident escalation ownership.
5. Approve measurable recovery acceptance criteria after a restore exercise.

Until those decisions and tests exist, F-01 remains OPEN / NOT PROVEN. This draft does not authorize Runtime integration, merge, release, publication, deployment, or activation.
