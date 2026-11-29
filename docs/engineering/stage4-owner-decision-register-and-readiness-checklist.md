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
5. The migration creates a NOLOGIN runtime role and CI exercises SET ROLE; a real login path and inherited privileges have not been proven. The application login must not receive CREATEROLE, table ownership, or superuser privileges.
6. Production controls remain out of scope: hosting, TLS, production secret management, encryption/key lifecycle, retention/deletion operations, backup/restore operations, trusted actor provenance, tenant isolation, and production recovery.
7. Caller-supplied actor identity is not itself proof of authenticated identity. Child-process tracking is not an OS sandbox; in-memory replay protection is not durable; cancellation is cooperative.

PR #84 remains Draft and unmerged. The passing CI result does not remove the above design and approval gates.


### 4.1 PR #86 — L1 isolated database preflight evidence

PR #86 ([validate L1 database isolation boundary](https://github.com/hamidyaghobi70-beep/infinyx/pull/86)) records a bounded validation change on `fix/stage4-l1-validation`, based on `fix/stage4-runtime-login-boundary`.

Exact candidate evidence:
- Head commit: `0808344fce6e2320839f9ee81bff729d4684ad21`
- Base commit: `f23f4a5ba635fdf04bb82a08a29a470150a8c323`
- GitHub Actions run: [46204500691](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/46204500691)
- Result: completed successfully; all five jobs passed, including the Stage 4 PostgreSQL integration job and its migration/runtime-role provisioning and integration-check steps.
- PR state at evidence capture: open, unmerged; two files changed (`.github/workflows/ci.yml` and `scripts/test-stage4-postgres-integration.sh`).

The script now checks both PostgreSQL URL destinations against loopback hosts, verifies the expected isolated database and LOGIN identity for migration and runtime connections, and checks the server listener scope. The ephemeral, job-scoped GitHub Actions PostgreSQL service is allowed its wildcard listener only under the designated integration job; local execution accepts loopback listener entries only. CI-generated migration/runtime passwords are masked before use.

Evidence limits:
1. This proves the checks passed in the exact CI run and commit above; it does not prove a separately configured local PostgreSQL instance is correctly secured.
2. The GitHub Actions service-container wildcard exception depends on the CI environment/job context and is a test-environment accommodation, not permission for a persistent or externally reachable database.
3. These checks are a configuration preflight, not a complete network-security boundary or production security assessment.
4. No production credentials, real user data, hosted database, backup operation, or deployment is covered.

L1 technical validation may be marked **passed for this exact CI candidate**. This does not approve the PR for merge, approve Stage 4 proposals, or complete the Stage 4 readiness checklist. The PR remains open and unmerged pending the owner's separate decision.


### 4.2 L1 — Synthetic fixture and test-output boundary review

Static review of the PR #86 candidate files records the following bounded evidence:

- Test database identity is explicit: `infinyx_stage4_test`; both migration and runtime connection checks require that database and their respective LOGIN identities.
- Schema fixtures use fixed CI-only identifiers and synthetic labels such as `tenant-ci`, `actor-ci`, `module-ci`, `profile`, and `display-name`.
- Adapter fixtures use generated UUIDs and synthetic labels such as `tenant-integration`, `actor-integration`, and `module-integration`; cleanup is scoped to the fixture operation IDs.
- No real-person, financial, wallet, production, or customer data appears in the reviewed Stage 4 integration fixtures.
- The adapter test's normal success output is a fixed completion message. The reviewed test files do not print connection strings, credentials, or fixture payloads.
- The workflow writes the temporary database URLs to the runner's `GITHUB_ENV`; the generated passwords are masked first. The reviewed Stage 4 integration job does not upload database contents or application logs as artifacts. The dependency-audit artifact contains dependency audit output, not database fixtures.
- The integration script uses generic refusal messages for failed preflight checks and does not enable shell tracing.

Review scope: `test/integration/stage4-postgres-schema.integration.sql`, `test/integration/stage4-runtime-login.integration.sql`, `test/integration/stage4-postgres-adapter.integration.mjs`, `scripts/test-stage4-postgres-integration.sh`, and the Stage 4 job in `.github/workflows/ci.yml`, all at PR #86 head `0808344fce6e2320839f9ee81bff729d4684ad21`.

This is a source-level fixture/output review, not proof that every possible failure path is incapable of exposing secrets. It supports the L1 synthetic-data boundary for the reviewed CI candidate only. Local machine configuration and any future test fixtures require their own checks before use. No production data or credential use is authorized.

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


## 9. Owner-approved tenant authority baseline — D1 through D8

**Decision date:** 2026-11-29  
**Source:** Owner approval recorded against PR #97, [Tenant Authority Owner Decisions](https://github.com/hamidyaghobi70-beep/infinyx/pull/97).  
**Status:** Approved as the first-version architectural policy baseline; implementation remains separately gated.

The owner approved all eight recommended defaults, with the qualifications recorded below:

| ID | Approved first-version policy | Implementation boundary |
|---|---|---|
| D1 | One designated platform owner controls tenant lifecycle and administrative recovery. | No tenant self-service creation or delegated platform-admin hierarchy yet. |
| D2 | Membership provisioning is owner-managed; invitations and tenant-admin self-service are deferred. | No public invitation endpoint or provisioning workflow approved. |
| D3 | Fixed platform-defined tenant roles; no custom roles. | Exact role-to-operation mapping must be validated against Core operations. |
| D4 | Memory read, write, and delete are independent permissions; audit and recovery are separate capabilities. | No schema, grant, or API contract approved. |
| D5 | Single owner may perform initial administrative actions with reason capture and durable audit. | Not equivalent to dual control; future multi-operator separation remains a separate design decision. |
| D6 | Revocation denies later attempts. A previously authorized attempt may finish only within a strict operation deadline and bounded execution budget. | No unlimited continuation; numeric bounds remain open and must be enforced/tested before runtime implementation. |
| D7 | Platform-owner-only recovery initially; evidence-based inspection/classification with reason and durable audit. | No blind replay, automatic effect retry, or state-changing recovery protocol approved. |
| D8 | Online authoritative membership/permission check for every protected request; no positive authorization cache or offline grace; fail closed on registry unavailability. | Concrete timeout/deadline values and runtime integration remain open. |

The approval is architectural policy only. It does not authorize schema/migration/SQL-grant changes, API/routes/headers, provider selection, provisioning implementation, runtime wiring, production credentials/data/use, merge, release, or deployment. Numerical D6 bounds must be chosen through the resource/deadline policy and validated before implementation.

The detailed recommendation and full owner decision record are maintained in [PR #97](https://github.com/hamidyaghobi70-beep/infinyx/pull/97). PR #97 remains a Draft documentation PR; this register update does not merge it or alter `main`.
