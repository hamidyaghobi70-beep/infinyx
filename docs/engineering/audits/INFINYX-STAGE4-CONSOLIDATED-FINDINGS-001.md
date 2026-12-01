# INFINYX Stage 4 — Consolidated Findings Register

**Document ID:** INFINYX-STAGE4-CONSOLIDATED-FINDINGS-001  
**Version:** 1.0.0-draft  
**Status:** Preliminary evidence register; not an independent audit report  
**Review baseline:** `main` at `b2c861c290b66f2a1f0046e45a1db1850155deab` (read on 2026-12-01)  
**Scope:** Stage 4 design PRs #101–#107, with source evidence explicitly pinned where applicable  
**Authority:** Repository owner retains all policy, implementation, merge, release, and deployment decisions.

## 1. Purpose and limitations

This register consolidates the currently identified Stage 4 findings and defines the evidence required to close them. It is an audit-planning and traceability artifact only.

It does **not**:
- constitute Hanieh's independent security/architecture audit;
- approve or freeze a schema, SQL protocol, identity provider, or runtime design;
- authorize DDL, migrations, runtime implementation, merge, release, or deployment;
- claim that documentation or a proposed test proves runtime behavior;
- close a finding merely because a related design document exists.

The PR documents are Draft and unmerged in the reviewed snapshot. Source-level claims must be revalidated against refreshed PR heads and exact source commits immediately before the independent audit.

## 2. Evidence baseline and PR map

The repository default branch `main` was read at:

- Commit: `b2c861c290b66f2a1f0046e45a1db1850155deab`
- Branch protection metadata reported `protected: true`; required status checks were not configured in the returned branch metadata.
- No changes to `main` were made for this document.

Reviewed Stage 4 PR metadata:

| PR | Subject | Head SHA | Base | State at review |
|---|---|---|---|---|
| #101 | PostgreSQL Tenant Registry persistence design | `b8e1312ac417508d32e952f4fa2d562b48e2e755` | #100 | Open / Draft / Unmerged |
| #102 | Admission, idempotency, and audit atomicity protocol | `d22f0ca5d60486f946371c7a20aef055b0b13edb` | #101 | Open / Draft / Unmerged |
| #103 | Transaction Unit of Work contract | `a104db83c8cdd9931d16f5ec0526d436d9190107` | #102 | Open / Draft / Unmerged |
| #104 | D7 runtime-limit source map | `ffe90b98325a979fec5564035ac0bcb245116b73` | #103 | Open / Draft / Unmerged |
| #105 | Independent audit handoff | `7c1b42cceb146c5a3f9dc7ff36fb6d06dc797b7b` | #104 | Open / Draft / Unmerged |
| #106 | Trusted principal and admission/revocation contract | `853b9285b24f266e78e26bed403f6fec60fc56fc` | #104 | Open / Draft / Unmerged |
| #107 | H-01/H-02/D6 technical decision brief | `cc4ce106831e796d382fc34f3015533a7e991716` | #104 | Open / Draft / Unmerged |

PR #105 records the audit inventory and pinned SHA table. PRs #106 and #107 are parallel branches from the #104 baseline; neither is a child of #105.

Review metadata:
- PR #101 had one `COMMENTED` review authored by the repository-owner account. It is not evidence of Hanieh's independent audit.
- No submitted PR reviews were returned for #102–#107 at the time of this check.
- PR #105 explicitly states that the independent audit has not yet been performed.

## 3. Consolidated findings

### CF-01 — Shared transaction boundary for admission, idempotency, and audit

**Severity:** High  
**Status:** Open — blocking

**Evidence:**
- PR #102 states that the existing `PostgresMemoryAuditAdapter` owns its pool and opens/commits a separate transaction in `recordDecision`.
- PR #102 states that its public API does not accept a caller-owned transaction/client and therefore cannot currently participate in the proposed atomic Registry + Idempotency + Audit transaction.
- PR #103 defines a shared-connection Unit of Work contract and makes independent audit review a pre-implementation checkpoint.

**Risk:** Calling independently committing adapter methods from inside another transaction does not make the overall operation atomic. Partial durable state could remain after failures between independent commits.

**Required evidence to close:**
1. A narrowly scoped transaction-aware repository/API that uses the composition-root-owned Unit of Work; do not expose a general-purpose database handle to Core.
2. Proof that admission, idempotency mapping, and initial audit evidence use one checked-out connection and one transaction.
3. Failure-injection tests at every statement boundary, proving full rollback before commit.
4. Commit-acknowledgement-loss tests proving that the same logical operation is resolved without minting a new ID or starting an uncertain effect.
5. Read-back of the complete durable tuple and connection/transaction lifecycle evidence.

**Closure authority:** Independent reviewer verifies the evidence; repository owner separately authorizes any implementation slice.

### CF-02 — Trusted principal is not proven in the inspected server composition

**Severity:** High  
**Status:** Open — blocking

**Pinned source evidence cited by PR #106:**
- Source snapshot commit: `08e17e47d038a28a9d4140c7461490acf79f904c`.
- `src/server.ts`, blob `cdc11d6554e28a43702c5cca7d9cc663851cfe6a`: line 8 constructs `new CoreEngine()` without auth/registry dependencies in that composition.
- `src/core/contracts.ts`, blob `a7cfa459f175eb8f101c334c3ec56a5d660e12d9`: documents `actorId` as caller-supplied and not authenticated by Core.
- `src/core/protected-operation-executor.ts`, blob `903d8828dec3fc4d417b1aa8ef99aa0d5c8fcd6c`: reads caller `actorId`, generates a fresh per-invocation UUID, and uses process-local WeakMap-based request tracking.

**Risk:** A caller-provided identity value is not proof of an authenticated principal. Process-local request identity is not a durable, retry-stable logical operation identity.

**Required evidence to close:**
1. Trace the real ingress path from credential/session validation to immutable server-derived principal construction.
2. Show that the principal's validated issuer + stable subject are used as the external identity key.
3. Show that tenant selection is not treated as an authorization grant and that the server-side registry is authoritative.
4. Demonstrate that caller-supplied `actorId` cannot establish authority.
5. Test missing, invalid, expired, wrong-issuer/audience credentials, cross-tenant access, membership changes, and retries.
6. Re-authorize every attempt online before idempotency lookup, consistent with the owner-approved D8 policy.

**Scope note:** The cited source evidence is pinned to the snapshot named above. It must be refreshed against the exact source commit(s) selected for the independent audit; this register does not claim that those blobs are the current `main` implementation.

### CF-03 — Admission and revocation serialization is not proven

**Severity:** High  
**Status:** Open — blocking

**Evidence:**
- PR #106 explicitly says the concrete database locking/isolation protocol and executable concurrency proof do not yet exist.
- PR #107 compares possible patterns but deliberately does not select a lock mode, isolation level, schema, or SQL protocol.

**Risk:** A membership read followed by a later admission write can race with a revocation commit unless both operations participate in a proven serialization protocol.

**Required evidence to close:**
1. A concrete PostgreSQL serialization strategy, including exact rows/versions and lock ordering.
2. A documented linearization point for admission versus revocation and role/membership changes.
3. Tests against real PostgreSQL, not mocks alone, covering simultaneous admission, revocation, role change, deadlock, serialization failure, and retry.
4. Proof that no database lock is held while a memory or external effect executes.
5. Evidence that any retry after a serialization failure performs fresh authentication and authorization.

**Closure authority:** Independent technical review plus repository-owner approval of the selected policy/protocol.

### CF-04 — D6 boundary for admitted-but-not-started work requires explicit reconciliation

**Severity:** High  
**Status:** Open — owner clarification and technical proof required

**Evidence:**
- PR #105 records the owner-policy constraint that revocation denies later attempts and that a pre-revocation authorized attempt may finish only within a strictly enforced operation deadline and bounded execution budget; numeric bounds remain open.
- PR #106 carries the same constraint and says D6 conformance cannot be claimed unless those bounds are enforceable.
- PR #107 compares admission-commit and effect-start-authorization-commit patterns without making the owner decision.
- PR #107 clarifies that `EFFECT_START_AUTHORIZED` records a database authorization boundary; it is not proof that the handler ran or that an effect occurred.

**Risk:** Treating an authorization marker as proof of effect execution can cause unsafe replay or false completion claims after a crash.

**Required evidence to close:**
1. A written owner decision that reconciles the D6 policy baseline with the exact revocation boundary for admitted-but-not-started work.
2. A precise definition of admission, effect-start authorization, actual effect start, and effect outcome.
3. Immutable server-derived deadline and bounded execution budget, with enforcement at every relevant effect boundary.
4. Crash/restart tests before and after the effect-start authorization boundary.
5. Explicit unknown-outcome and recovery behavior; no blind replay and no exactly-once claim without proof.

**Owner decision:** Required. This register does not choose between the alternatives described in PR #107.

### CF-05 — D7 resource limits are mapped but not a complete approved policy

**Severity:** Medium  
**Status:** Open — owner policy values required

**Evidence:**
- PR #104 is explicitly design evidence only and selects no new numeric threshold.
- PR #104 notes that existing request-rate limits do not establish global/per-class admission quotas, bounded queue capacity, a durable D6 execution lease, or hard cancellation.
- PR #104 warns that an AbortSignal is cooperative and is not proof of forced handler termination.

**Required owner decisions and evidence:**
1. Protected operation classes and applicable budgets.
2. Active-operation and queue limits.
3. Database pool/acquisition, statement, lock, and transaction timeouts.
4. End-to-end operation deadline and execution budget.
5. Retry count, backoff, and retry budget.
6. Cancellation, shutdown, restart, and recovery semantics.
7. Boundary tests and load/failure tests demonstrating enforcement.

**Closure authority:** Repository owner approves numeric policy; independent reviewer verifies that the implementation enforces it.

### CF-06 — Independent security/architecture audit is pending

**Severity:** High  
**Status:** Open — blocking

**Evidence:**
- PR #105 states: audit package prepared; independent audit not yet performed.
- PR #105 requires exact source/PR snapshots, source trace, PostgreSQL privilege and lifecycle review, concurrency/failure analysis, and an explicit implementation gate.
- The owner-authored COMMENTED review on PR #101 is a bounded design review, not Hanieh's independent report.

**Required evidence to close:**
1. Hanieh's independent report with reviewer identity and independence/scope declaration.
2. Refreshed exact SHA inventory and full diffs for all in-scope PRs.
3. Source trace for each material security claim.
4. PostgreSQL SQL, roles/grants, ownership, search_path, connection lifecycle, and transaction-boundary review.
5. Concurrency, crash, commit ambiguity, audit failure, non-cooperative handler, pool exhaustion, deadlock, restart, and recovery analysis.
6. Findings with severity, evidence, remediation, residual risk, and explicit disposition.
7. Separate repository-owner decision on whether a named implementation slice may proceed.

## 4. Cross-cutting acceptance controls

The following controls apply across the findings and must be included in the independent review:

- **Authorization order:** every attempt authenticates and checks current authorization before idempotency lookup.
- **Idempotency binding:** bind the client token to verified principal, tenant, operation definition, and canonical request fingerprint.
- **Stable identity:** retries resolve the same durable logical operation; execution-attempt identifiers remain distinct.
- **Unknown commit:** an unknown commit acknowledgement remains unknown until the same logical operation's complete durable tuple is resolved. Do not create a new logical ID or start an uncertain effect.
- **Incomplete tuple:** missing or mismatched tuple data is an integrity failure; do not silently repair it or mint a replacement mapping.
- **Effect semantics:** an authorization-to-start marker is not evidence that an effect happened.
- **Recovery:** recovery is owner-controlled, evidence-based, reason-recorded, and durably audited; no blind replay.
- **No exactly-once claim:** do not claim exactly-once effect semantics unless the complete effect boundary and recovery behavior are actually proven.
- **Audit integrity:** preserve append-only evidence and verify behavior when audit persistence fails.
- **Fail closed:** missing identity, registry, transaction, audit, or outcome evidence must not result in protected execution.

## 5. Consolidated status and implementation gate

| Finding | Current disposition | Required next authority/evidence |
|---|---|---|
| CF-01 | Open / High | Transaction-aware UoW design, PostgreSQL failure tests, independent verification |
| CF-02 | Open / High | Verified-principal ingress wiring and negative security tests |
| CF-03 | Open / High | Concrete PostgreSQL serialization protocol and race tests |
| CF-04 | Open / High | Founder clarification of D6 boundary and enforceable bounds |
| CF-05 | Open / Medium | Founder-approved D7 values and enforcement tests |
| CF-06 | Open / High | Hanieh's independent report and owner disposition |

**Implementation Gate: CLOSED.**

No DDL, migration, schema implementation, runtime implementation, merge, release, or deployment is authorized by this document. Opening a future implementation gate requires:
1. completion of the independent audit;
2. explicit disposition of all Critical/High findings;
3. approved D6/D7 policy where applicable; and
4. separate, explicit repository-owner authorization for a named implementation slice.

## 6. Next review procedure

1. Immediately before the independent audit, refresh PR metadata, head SHAs, base SHAs, changed-file lists, full diffs, and relevant source blobs.
2. Compare the refreshed inventory against PR #105's pinned inventory; record every divergence. Do not silently substitute refs.
3. Ask Hanieh to review the refreshed frozen snapshot, not this register as a substitute for source review.
4. Update each finding only when its required evidence is attached and independently assessed.
5. Keep all documentation PRs Draft until the owner explicitly directs otherwise.

## 7. Change and evidence log

| Item | Evidence |
|---|---|
| Review baseline | `main` = `b2c861c290b66f2a1f0046e45a1db1850155deab` |
| PR inventory | #101–#107 metadata and patch snapshots read on 2026-12-01 |
| Review inventory | #101 one owner-authored COMMENTED review; #102–#107 no submitted reviews returned |
| Source snapshot | #106-cited source commit `08e17e47d038a28a9d4140c7461490acf79f904c` |
| Code/runtime changes | None |
| Tests executed for this document | None |
| Merge/release/deployment | None |

---

**Document control:** This is a preliminary consolidated register. Any later change in finding status must cite the exact commit, file/blob, test result, independent review evidence, and owner decision where required.
