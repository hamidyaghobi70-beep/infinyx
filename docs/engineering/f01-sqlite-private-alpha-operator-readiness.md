# F-01 SQLite Private Alpha Operator Readiness

**Status: OPERATOR PROFILE DRAFT — NOT APPROVED**  
**Scope:** Local, single-owning-process Private Alpha candidate  
**Storage:** Dedicated file-backed SQLite Audit database  
**Runtime integration:** Candidate wired on remediation branch; exact-head CI verification pending  
**Release status:** F-01 OPEN / NOT PROVEN

This checklist makes the operational decisions and evidence gaps explicit. It does not choose retention periods, backup schedules, recovery objectives, operator identities, or filesystem permissions on behalf of the Founder.

## 1. Required deployment profile

**Founder-selected database path (2026-12-04):** `/var/lib/infinyx/private-alpha/audit.sqlite`. This is the approved target path for the Private Alpha profile, not evidence that the directory exists or is mounted persistently on a deployment host. The host, volume, mount lifecycle, service identity, ownership, and permissions must still be verified.

| Control | Required decision/evidence | Current status |
|---|---|---|
| Database path | Founder-selected absolute path: `/var/lib/infinyx/private-alpha/audit.sqlite`; deployment must bind it to a persistent local filesystem and verify volume/mount lifecycle | PATH SELECTED; HOST/VOLUME VERIFICATION OPEN |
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
- [ ] Exact-head CI verifies that missing, read-only, and unavailable Audit storage prevents server startup and that no HTTP listener is opened.
- [x] Deterministic SQLite write-failure fixture (`RAISE(ABORT, 'database or disk is full')`) asserts `AUDIT_STORAGE_UNAVAILABLE` and verifies no event row is present. This is a simulated SQLite write failure, **not** proof of an actual filesystem ENOSPC condition; CI evidence for the exact commit is pending.
- [x] Offline backup/restore test copies the database only after closing the writer, restores to an isolated path, runs `PRAGMA integrity_check`, verifies expected event identity/content, and reopens through the Audit adapter. This proves the offline-copy fixture only; it does not prove a live online backup procedure or operational backup scheduling. CI evidence for the exact commit is pending.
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

## 5. Runtime integration candidate status

The active Private Alpha server composition now requires an absolute `AUDIT_DB_PATH`, opens the dedicated SQLite Audit store before HTTP startup, injects it directly into the protected-operation executor, and closes it through the Core module shutdown hook after the protected-operation drain. Intent acknowledgement precedes Handler admission; terminal outcome acknowledgement precedes a successful result. Audit failures are represented as `audit_unresolved`, and the Handler is not automatically replayed.

This is candidate implementation evidence only. Exact-head CI is pending. The configured path is not a Founder-selected deployment path: the persistent volume, owner identity, permissions, backup/restore operations, retention, access roles, and recovery owner remain OPEN. The integration does not make the local SQLite file tamper-proof and does not provide an operator-facing restart reconciliation workflow.

F-01 remains OPEN / NOT PROVEN until the operator profile is decided, exact-head CI is green, required operational evidence is collected, and the exact candidate is independently reviewed.

## 4. Founder decisions required before operational acceptance

1. Verify the target Private Alpha host/filesystem and service identity against the Founder-selected database path.
2. Approve the backup cadence, destination, access protection, and recovery owner.
3. Approve retention duration and the authorized deletion/maintenance process.
4. Approve data access roles and incident escalation ownership.
5. Approve measurable recovery acceptance criteria after a restore exercise.

Until those decisions and tests exist, F-01 remains OPEN / NOT PROVEN. This draft does not authorize Runtime integration, merge, release, publication, deployment, or activation.
