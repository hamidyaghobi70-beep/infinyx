# Stage 4 Owner Decision Register and Implementation Readiness Checklist

- Document ID: INFINYX-STAGE4-DECISION-REGISTER-001
- Status: **Proposed; not approved for implementation**
- Scope: Stage 4 local/self-hosted, synthetic test-data environment only
- Baseline commit: `fe7563e63d015b4168dd398daf73df79aa7abb23`
- Related implementation PR: [PR #84](https://github.com/hamidyaghobi70-beep/infinyx/pull/84)
- Governance: owner approval is required for decisions and separately for implementation/merge/release/deployment.

## 1. Purpose and authority

This register consolidates the Stage 4 design proposals so that owner decisions, implementation prerequisites, technical blockers, and out-of-scope production concerns are visible in one place.

It is a planning and governance document only. It does not approve any proposal for implementation, change runtime behavior, authorize database or backup operations, or declare Stage 4 complete.

The owner's current initial direction is:

| Area | Current direction | Boundary |
|---|---|---|
| Database | PostgreSQL | Local/self-hosted only |
| Execution | Local | No public or LAN listener; any future listener is restricted to loopback unless separately approved |
| Data | Test data | Synthetic and non-sensitive only |
| Key custody | Owner-held | No key material in repository, CI, logs, or ordinary artifacts |
| Backup | Encrypted | Destination, method, lifecycle, and recovery remain undecided |

These are constraints and initial directions, not production authorization.

## 2. Consolidated proposal inventory

| Register key | Proposal | Current status |
|---|---|---|
| D3 | [Test-data retention and deletion](stage4-test-data-retention-deletion-proposal.md) | Proposed; owner decisions open |
| D4 | [Durable audit trail design](stage4-durable-audit-trail-design-proposal.md) | Proposed; owner decisions open |
| D6 | [Versioned memory value envelope](stage4-versioned-memory-value-envelope-proposal.md) | Proposed; owner decisions open |
| D7 | [Resource, quota, deadline, and concurrency policy](stage4-resource-quota-deadline-concurrency-proposal.md) | Proposed; owner decisions open |
| B&R | [Backup and restore policy](stage4-backup-restore-policy-proposal.md) | Proposed; owner decisions open |
| PR #84 | PostgreSQL audit adapter reconciliation | Draft implementation PR; not merged |

All proposal documents remain non-authoritative until explicitly approved by the owner. A proposal's presence in the repository is not implementation permission.

## 3. Owner decision register

No numeric threshold, cryptographic algorithm, retention period, or operational schedule is silently selected by this register.

### 3.1 D3 — Retention and deletion

Owner decisions still required:
- Data classes and which synthetic test records belong to each class.
- Retention/expiry period for each class.
- Expiry evaluation cadence, grace period, and purge scheduling.
- Logical deletion versus physical purge expectations and the evidence each must produce.
- Authority, storage, integrity, and retention period for deletion tombstones/ledger.
- Treatment of copies in backups and restore-time reconciliation.
- Retention of minimal deletion evidence without retaining deleted payloads.
- Restore behavior when the deletion ledger is unavailable or unverifiable.

Readiness condition: an approved policy must define the source of truth for deletion and prove that restore cannot silently resurrect expired/deleted records.

### 3.2 D4 — Durable audit trail

Owner decisions still required:
- Canonical event fields and canonical serialization rules.
- Hash algorithm and versioned record/checkpoint format.
- Writer coordination and concurrency model.
- Durability boundary and what acknowledgement means.
- Checkpoint frequency, custody, integrity, rotation, and retention.
- Audit data encryption and access policy.
- Recovery behavior for partial tails, missing records, invalid checkpoints, and interrupted writes.
- Evidence needed to detect rollback or replacement of both records and checkpoints.

Important limitation: a hash chain by itself does not prove that the newest records were not deleted, nor does it prevent an attacker from rewriting the entire file and its checkpoint. Any stronger tamper-evidence claim needs an independently protected trust anchor.

Readiness condition: the owner approves the threat model, format, trust anchor/custody model, recovery semantics, and testable integrity claims.

### 3.3 D6 — Versioned memory value envelope

Owner decisions still required:
- Supported envelope and payload versions.
- Required versus optional fields and compatibility rules.
- Payload encoding and size/type limits.
- Unknown-version read and mutation behavior.
- Migration ordering, determinism, idempotency, and atomic replacement.
- Rollback and recovery after partial migration.
- Migration provenance and audit evidence.
- Compatibility window and retirement policy for old versions.

Readiness condition: version compatibility and fail-closed mutation behavior are specified, with deterministic migration and rollback acceptance tests.

### 3.4 D7 — Resource, quota, deadline, and concurrency

Owner decisions still required:
- Which resource dimensions are controlled and at what scope.
- Numeric caps and their operational rationale; none are selected here.
- Admission behavior at capacity: reject, queue, or another explicitly approved policy.
- Rate-limit algorithm, identity key, and restart/reset semantics.
- Deadline definition, propagation, and behavior when a deadline expires.
- Cancellation semantics and distinction between cancellation request and actual settlement.
- Same-key concurrency, idempotency, and duplicate request behavior.
- Fairness, starvation prevention, and interaction with database pools and audit writes.

Readiness condition: admission, reservation, settlement, cancellation, and idempotency semantics are consistent and covered by focused tests. Reservations must not be released merely because a caller stopped waiting; release must follow the defined underlying-work settlement boundary.

### 3.5 B&R — Backup and restore

Owner decisions still required:
- Recovery scenarios and assurance level.
- RPO and RTO.
- PostgreSQL backup method.
- Backup cadence and triggers.
- Exact local destination and failure-domain separation.
- Whether a second offline/separately controlled copy is required.
- Encryption method and owner-controlled key creation, storage, recovery, and rotation.
- Artifact integrity and manifest format.
- Retention/expiry aligned with D3.
- Deletion-ledger authority and availability during restore.
- PostgreSQL version, schema, migration, extension, and role compatibility.
- Restore approval authority and target promotion procedure.
- Restore-drill frequency and evidence retention.
- Failure alerting, retry behavior, and manual recovery responsibility.

Readiness condition: at least one successful, repeatable end-to-end restore drill into an isolated local target, with integrity, key, schema, deletion-ledger, and audit-continuity checks passing. A file existing is not proof of recoverability.

## 4. PR #84 — implementation evidence and limits

PR #84 is the PostgreSQL audit-adapter reconciliation implementation on `feat/stage4-postgres-audit-reconciliation`, targeting `integration/infinyx-core-runtime-v1`.

Recorded CI evidence:
- Commit tested: `3c9e60a13559b746cbe86412434be082cc2979d0`
- Workflow run: [46200474895](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/46200474895)
- Recorded result: five jobs passed on that commit, including PostgreSQL Stage 4 integration, Ubuntu, Windows, macOS, and dependency security audit.

This is evidence for that exact commit and run only. It is not evidence that this decision-register branch has CI, that later commits are tested, or that Stage 4 is complete.

Known limitations and prerequisites:
1. The adapter is not yet connected to GuardedMemoryPort. The current MemoryAuditPort contract does not provide the stable operation identity/reconciliation semantics needed for that connection; changing the contract requires a separately approved scope.
2. `listUnresolved` cursor scanning is not snapshot-consistent. Full scans from a null cursor must be repeated periodically unless a stronger consistency design is approved and implemented.
3. The lost-ack test covers server-side COMMIT followed by a fresh adapter instance, but does not establish actual process termination/restart recovery with a newly created pool.
4. The `pg` package is installed in a temporary CI directory for the integration job; runtime dependency, configuration, credentials, and role-membership design remain open.
5. **Superseded for the bounded local test scope by the separate L2 follow-up below:** the original PR #84 migration created a NOLOGIN runtime role and CI exercised SET ROLE, so a real login path and inherited privileges were not proven on the PR #84 head. The follow-up validates a real runtime LOGIN on its own branch; it does not update PR #84 or imply that PR #84 contains this change.
6. Production controls remain out of scope: hosting, TLS, production secret management, encryption/key lifecycle, retention/deletion operations, backup/restore operations, trusted actor provenance, tenant isolation, and production recovery.
7. Caller-supplied actor identity is not itself proof of authenticated identity. Child-process tracking is not an OS sandbox; in-memory replay protection is not durable; cancellation is cooperative.

PR #84 remains Draft and unmerged. The passing CI result does not remove the above design and approval gates.

### 4.1 L2 follow-up — real PostgreSQL runtime LOGIN and least-privilege validation

A bounded follow-up was implemented separately from PR #84:

- Branch: `fix/stage4-runtime-login-boundary`
- Tested head commit: `8c6cac77ae7298dd55e14592ba01afa574f86ba2`
- Compare base: `3c9e60a13559b746cbe86412434be082cc2979d0`
- Compare result: 2 commits ahead, 0 behind; 6 files changed.
- Branch diff: [L2 runtime-login change](https://github.com/hamidyaghobi70-beep/infinyx/compare/3c9e60a13559b746cbe86412434be082cc2979d0...8c6cac77ae7298dd55e14592ba01afa574f86ba2)
- CI run: [46202219455](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/46202219455)

The follow-up makes the migration role and runtime role pre-provisioned prerequisites instead of creating or altering the runtime role in the migration. Migration preflight checks the migrator identity and rejects elevated role attributes. The runtime role is a NOLOGIN group with a separate runtime LOGIN member. CI provisions isolated temporary credentials for the two logins; no persistent production credentials are involved.

A TCP connection using `RUNTIME_DATABASE_URL` verifies the actual `session_user` and `current_user`, role attributes and membership, schema access, table read access, and absence of direct table write privileges. It also verifies that the runtime login cannot directly INSERT/UPDATE/DELETE audit rows, while the approved SECURITY DEFINER functions owned by the migration role can record decisions and outcomes. PUBLIC EXECUTE is denied. The adapter integration tests run through the runtime LOGIN rather than simulating it with SET ROLE.

Recorded CI result for exact commit `8c6cac77ae7298dd55e14592ba01afa574f86ba2`:
- Workflow run: [46202219455](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/46202219455)
- `verify` on macOS: success
- `verify` on Ubuntu: success
- `verify` on Windows: success
- Stage 4 PostgreSQL integration: success
- Dependency Security Audit: success

This evidence supports the narrow claim that the defined CI checks validated a real local PostgreSQL runtime login and the tested least-privilege boundaries on that commit. It does not establish production security, production credential handling, process-restart recovery, or approval to merge. The branch is separate; PR #84 remains on its previously recorded head until separately changed and approved.

## 5. Separate the work into three kinds of gates

### Gate A — Owner decisions

Resolve only the decisions needed for the next bounded implementation slice. Decisions may be staged; do not force unrelated production-only choices into the local synthetic test scope.

### Gate B — Implementation readiness

For each approved slice:
- Write a narrowly scoped implementation plan identifying exact files and contracts.
- State invariants and failure behavior before coding.
- Keep changes on a feature/documentation branch, not `main`.
- Add focused positive, negative, concurrency, restart/recovery, and boundary tests as relevant.
- Run the applicable CI and record exact commit SHA, run ID, jobs, and results.
- Perform one bounded technical review and close the issue with evidence.

### Gate C — Project-end independent review and founder authorization

The independent human review is scheduled as one integrated review at the end of the project, consistent with the owner's governance decision. It is not a recurring approval ritual for every small change.

That does not suspend ordinary engineering tests, CI, security checks, or bounded technical review during development.

Merge, release, and deployment each require separate explicit founder authorization. No authorization is implied by a green CI run, a completed proposal, or a general instruction to continue development.

## 6. Stage 4 implementation readiness checklist

A Stage 4 completion claim must not be made until the applicable items below have evidence and owner approval.

- [ ] Owner decisions required for the selected Stage 4 scope are explicitly recorded.
- [ ] D3 retention/deletion behavior and restore reconciliation are specified and tested.
- [ ] D4 audit format, durability boundary, checkpoint trust model, and recovery behavior are approved and tested.
- [ ] D6 version compatibility, migration, rollback, and unknown-version behavior are approved and tested.
- [ ] D7 resource admission, quotas, deadlines, cancellation, settlement, and idempotency behavior are approved and tested.
- [ ] PR #84 adapter contract integration is either completed under an approved scope or explicitly deferred with its boundary documented.
- [ ] Actual database login/role privileges are validated without excessive privileges.
- [ ] Process restart and lost-ack recovery are tested at the required boundary.
- [ ] Backup/restore design decisions are approved; implementation and at least one isolated end-to-end restore drill are evidenced if backup is part of the completion scope.
- [ ] Retention, audit, migration, and backup behavior are consistent with one another.
- [ ] All applicable CI results are green on the exact final candidate SHA.
- [ ] Known limitations and excluded production controls are documented.
- [ ] Integrated independent human review is completed at project end.
- [ ] Founder explicitly decides whether to authorize merge, release, or deployment; each remains a separate decision.

A checkbox is not complete merely because a proposal describes the intended behavior. It requires implementation or an explicit, justified scope exclusion plus supporting evidence.

## 7. Explicit exclusions and safety boundaries

Until separately designed and approved:
- No production data, real personal/financial/wallet data, or production credentials.
- No public or LAN listener; local-only scope remains in force.
- No hosted database or hosted backup service.
- No real key generation, custody migration, or key rotation as part of documentation work.
- No live backup, restore, purge, deletion, or destructive database operation.
- No tenant-isolation or production disaster-recovery claim.
- No agent tool execution or external side effects; Tool Gateway remains a prerequisite.
- No Stage 5 enablement as an automatic consequence of Stage 4 progress.

## 8. Current repository action boundary

This register is a documentation proposal only. It does not:
- modify PR #84 or its implementation branch;
- change database schema, migrations, runtime code, dependencies, or configuration;
- create a PR or request reviewers;
- merge anything or alter `main`;
- release or deploy any artifact;
- approve implementation of D3, D4, D6, D7, or Backup & Restore.

Next work should select the smallest decision set needed for one bounded Stage 4 implementation slice, record the owner's explicit choices, and only then prepare a separate implementation plan.
