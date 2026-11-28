# Stage 4 Staged Owner Decisions: Local Test Scope vs Later Operational Scope

- Document ID: INFINYX-STAGE4-DECISION-STAGING-001
- Status: **Proposed; not approved for implementation**
- Parent decision register: `376a7b9c0ff54e975c33645b4419b754cbaba50e`
- Scope: Stage 4 local/self-hosted synthetic test environment
- Related implementation PR: [PR #84](https://github.com/hamidyaghobi70-beep/infinyx/pull/84)

## 1. Purpose

This document prevents two opposite mistakes:
1. Starting implementation while a decision essential to safe local testing is still unknown.
2. Blocking all local engineering work on production-only decisions that are not needed for the approved synthetic test scope.

It classifies decisions by when they are genuinely required. It does not approve implementation, choose unprovided numeric values, or expand the Stage 4 scope.

## 2. Fixed boundaries already supplied by the owner

The following are treated as the current direction for the bounded test scope:

- PostgreSQL, local/self-hosted.
- Synthetic, non-sensitive test data only.
- Owner-held key custody; no key material in source control, CI, logs, or ordinary artifacts.
- Encrypted backup is the intended direction, but no backup operation is authorized.
- Any future local listener is loopback-only; no public or LAN exposure.
- No production credentials, production workloads, or real personal, financial, or wallet data.
- No merge, release, or deployment without separate explicit founder authorization.
- `main` remains untouched unless separately and explicitly authorized.
- Agent/tool execution remains disabled; this work does not authorize Stage 5.

These are boundaries, not blanket approval for database operations or implementation.

## 3. Decisions required before the next bounded local test implementation

Only the decisions directly needed by the selected implementation slice must be resolved. If a slice does not exercise a subsystem, its detailed decisions need not block that slice.

### L1 — Data and environment boundary

**Already decided:** local/self-hosted PostgreSQL; synthetic, non-sensitive test data; no production use.

**Still required before a test touches data:**
- A short fixture/data inventory proving that test inputs are synthetic.
- Confirmation that logs, test artifacts, and failure reports do not accidentally include secrets or sensitive payloads.
- A named test database/schema and explicit separation from any other local database that may contain non-test data.

No real user data should be introduced to make tests more realistic.

### L2 — Database runtime identity and least privilege

**Required before connecting an application runtime to PostgreSQL:**
- Identify the database login role used by the local test runtime.
- Document role membership and effective inherited privileges.
- Demonstrate that the application login is not superuser, database owner, or CREATEROLE.
- Demonstrate that direct table writes are unavailable where writes are intended to pass only through approved database functions.
- Keep migration/administrative privileges separate from the runtime identity.
- Test the actual login path, not only a privileged CI session using SET ROLE.

The exact local credential storage mechanism must be decided before a real runtime connection is enabled. Credentials must not be committed or printed in logs.

This is a local test safety prerequisite, not a complete production IAM design.

### L3 — Audit operation identity and outcome semantics

**Required before adapter-to-memory contract integration or any retry/reconciliation behavior is enabled:**
- Define the stable operation identity across retries.
- Define which fields are immutable for an operation.
- Define the allowed decision/outcome state transitions.
- Define what the caller sees after an uncertain/lost acknowledgement.
- Define how duplicate requests are distinguished from conflicting reuse of an operation ID.
- Test atomicity and idempotency at the actual contract boundary.

Do not change the MemoryAuditPort or GuardedMemoryPort contract implicitly. A contract change needs its own narrow implementation plan and explicit approval.

### L4 — Recovery claim boundary for the current test slice

**Required now:** document exactly what the current tests prove and do not prove.

The existing lost-ack test is not proof of process restart recovery with a newly created pool. Until such a test exists, local recovery claims must remain limited to the observed test behavior.

A real process-restart test becomes mandatory before claiming restart/recovery readiness or relying on that behavior for a wider Stage 4 integration.

### L5 — Actor identity in synthetic tests

Before any audit event is treated as attributable:
- Document that test actor identifiers are synthetic fixture values.
- Do not describe caller-supplied actorId as authenticated identity.
- Keep trusted authentication/authorization integration outside this test-only claim unless separately designed and approved.

## 4. Decisions that can be deferred until the relevant feature is selected

Deferral is not approval. These items remain open and must be resolved before implementing or claiming the corresponding capability.

| Topic | Can be deferred until | Must be decided before |
|---|---|---|
| D3 full retention periods, purge cadence, physical deletion evidence | Automated retention/purge is selected | Any automated deletion/purge or retention-compliance claim |
| D3 authoritative tombstone ledger and restore reconciliation | Backup/restore or deletion resurrection protection is implemented | Any restore that could reintroduce expired/deleted data |
| D4 canonical serialization, hash/checkpoint format, trust anchor | Durable hash-chain audit is selected | Any claim of tamper evidence or durable chain verification |
| D4 checkpoint custody, rotation, retention, external anchoring | Checkpoint lifecycle is designed | Relying on checkpoints for rollback/deletion detection |
| D6 complete envelope schema and payload compatibility matrix | Versioned memory persistence is selected | Persisting or migrating versioned memory values |
| D6 migration/rollback/provenance rules | A migration path is selected | Running a memory value migration |
| D7 numeric quotas and rate limits | Resource policy is selected for implementation | Enforcing capacity/rate guarantees or advertising numeric limits |
| D7 fairness and queueing policy | Queued admission or competing workloads are introduced | Enabling the relevant queue/concurrency behavior |
| B&R RPO/RTO, backup method, cadence, destination | Backup implementation is selected | Creating operational backups or making recovery-time/data-loss claims |
| B&R key lifecycle and restore drill | Backup implementation is selected | Encrypting, decrypting, or restoring backup artifacts |
| Production TLS, hosting, secrets, monitoring, disaster recovery | Production deployment planning | Any production readiness or deployment claim |
| Tenant isolation | Multi-tenant scope is explicitly introduced | Any multi-tenant support claim |

## 5. Cross-cutting rules that cannot be deferred

These are not optional production hardening items; they apply to every local test slice:

- Fail closed when required validation, authorization, integrity, or state checks cannot be completed.
- Do not log secrets, credentials, key material, or sensitive payloads.
- Do not claim a stronger guarantee than the test actually demonstrates.
- Do not release a reservation or declare work settled merely because a caller stopped waiting; use the actual settlement boundary defined by the relevant contract.
- Do not run destructive cleanup, purge, restore, or overwrite operations without a separately approved procedure.
- Keep test fixtures synthetic and the database isolated.
- Record exact commit SHA and relevant CI run/job evidence for every implementation candidate.

## 6. Recommended implementation sequence

This is a proposed sequence, not an authorization to start every item.

1. **Close the local test boundary:** record fixture inventory, isolated database identity, and log/artifact scrubbing expectations.
2. **Validate runtime database permissions:** prove the real local runtime login and effective least-privilege grants.
3. **Freeze the audit contract boundary:** document stable operation identity, immutable fields, state transitions, and uncertain-ack behavior before connecting the adapter to GuardedMemoryPort.
4. **Add only the recovery test needed for the next claim:** distinguish fresh adapter instance from actual process restart; do not claim the latter until tested.
5. **Select one next capability:** D3, D4, D6, D7, or B&R only when the roadmap actually needs it. Resolve that capability's owner decisions before implementation.
6. **Run focused tests and CI:** exact SHA, run ID, jobs, and outcomes are recorded; no broad unrelated refactor.
7. **Close the bounded slice:** one technical review, evidence recorded, and no repeated audit loop absent a new material finding.

The project-end integrated independent human review remains scheduled for the end of the project. This does not remove normal tests, CI, or engineering review during development.

## 7. PR #84 current evidence boundary

At the time this document was prepared, PR #84 was observed as:
- Open.
- Draft.
- Unmerged.
- Base: `integration/infinyx-core-runtime-v1`.
- Head: `feat/stage4-postgres-audit-reconciliation`.
- Head SHA: `3c9e60a13559b746cbe86412434be082cc2979d0`.

The recorded passing workflow run `46200474895` applies to that exact SHA. It does not establish that this documentation branch has CI, that a later PR head is tested, or that the outstanding runtime-role and process-restart gaps are closed.

PR #84 remains subject to its own scope and approval boundary. This document does not update its code, PR body, status, reviewers, or merge state.

## 8. Explicit non-authorization

This document does not authorize:
- implementation of D3, D4, D6, D7, or Backup & Restore;
- changing the MemoryAuditPort or GuardedMemoryPort contract;
- running live backup, restore, purge, or destructive database actions;
- introducing production data, production credentials, hosted infrastructure, or network exposure;
- enabling agent tools or external side effects;
- creating or merging a PR;
- merging to any branch, changing `main`, releasing, or deploying.

Each implementation slice requires a separately scoped plan and explicit owner authorization where it changes behavior or crosses an approval boundary.

## 9. Completion rule

A decision is considered resolved only when:
1. the owner has explicitly selected or rejected the option;
2. the decision and its scope are recorded;
3. the implementation plan reflects it, if implementation is authorized; and
4. the relevant tests/evidence support any resulting engineering claim.

An item marked deferred remains open; it is not silently treated as approved or completed.
