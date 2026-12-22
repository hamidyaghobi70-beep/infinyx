# INFINYX — Stage 4 Architecture Decision Baseline R1

- **Document ID:** INFINYX-STAGE4-ARCH-DECISION-BASELINE-R1
- **Version:** R1.0
- **Status:** PROPOSED — FOUNDER DECISIONS RECORDED
- **Scope:** Stage 4 Architecture, Security, Admission, Execution and Recovery
- **Repository registration:** Proposed through a dedicated documentation branch and Draft PR
- **Technical approval:** Pending independent evidence-based review
- **Implementation gate:** CLOSED
- **Operational authorization:** NOT GRANTED

## 1. Purpose

This document records the Stage 4 architecture decision baseline and the Founder decisions captured for protected-operation admission, revocation ordering, execution bounds, and recovery. It is a decision and verification baseline; it is not an implementation specification that independently authorizes code, schema, migration, deployment, release, or runtime activation.

The baseline is intended to:
- preserve explicit decisions and distinguish them from unresolved design details;
- provide testable acceptance criteria for future implementation proposals;
- identify cross-cutting controls and evidence required before technical approval;
- keep architecture approval, repository registration, and operational authorization separate.

## 2. Governance and status model

The following statuses are independent and must not be conflated:

1. **Registration Status** — the document has a verifiable commit on a named branch and has been read back from that branch.
2. **Technical Approval Status** — the content and its relationship to the implementation have been independently reviewed against direct repository evidence and acceptance criteria.
3. **Operational Authorization Status** — the Founder has explicitly authorized a particular implementation or operational action.

A documentation commit or Draft PR does not imply technical approval, adoption into the mainline, or implementation authorization.

### 2.1 Change-control rules

- The Founder is the final decision-maker.
- The main branch must not be modified directly for this document.
- This document must be proposed on a dedicated branch and kept in a Draft PR until separately authorized for review/merge.
- No merge, release, deployment, migration, schema change, code change, or runtime activation is authorized by this document.
- Any later implementation proposal must identify its exact scope, immutable source/base SHA, tests, rollback/recovery plan, and evidence.
- Unknown or ambiguous outcomes must be investigated and resolved; they must not be treated as successful completion.

## 3. Founder decision D6-B — revocation and effect-start ordering

**Decision:** Option B is selected as the architectural baseline.

### 3.1 Required ordering

- An EFFECT_START_AUTHORIZED record is committed in a separate transaction immediately before the protected effect is allowed to start.
- Revocation and effect-start authorization serialize against authoritative common database state.
- If revocation commits first, the effect-start authorization must be denied.
- If effect-start authorization commits first, that already-authorized attempt may continue only within its approved immutable deadline and budget.
- Any new attempt after revocation must be denied.
- An unknown transaction outcome must never cause blind replay. The same logical operation must first be resolved using authoritative state.

### 3.2 Meaning and limits of the authorization record

EFFECT_START_AUTHORIZED records the authorization boundary only. It is not evidence that:
- the handler was invoked;
- the handler completed;
- an external side effect occurred;
- an external side effect succeeded.

Those facts require separate, trustworthy execution and outcome evidence.

### 3.3 Still unresolved

The following values and contracts remain open and require explicit design evidence and Founder approval before implementation:
- exact immutable deadline for an already-authorized attempt;
- exact execution budget and its accounting semantics;
- authoritative transaction/locking/isolation strategy;
- durable representation and lifecycle of authorization, revocation, and outcome records;
- reconciliation protocol for unknown commit acknowledgements and external-effect outcomes.

### 3.4 D6-B acceptance scenarios

A future implementation must provide automated evidence for at least:

1. Revocation commits before effect-start authorization — authorization denied.
2. Effect-start authorization commits before revocation — the authorized attempt is bounded by its immutable deadline and budget.
3. Concurrent revocation/authorization race — database serialization yields one valid order and no contradictory result.
4. Crash before authorization commit — no authorization is assumed.
5. Crash after authorization commit but before handler invocation — authorization is not misreported as handler execution.
6. Unknown commit acknowledgement — same logical operation is resolved; no blind replay.
7. Deadline expiration — no further protected effect is permitted for the expired attempt.
8. Budget exhaustion — no further protected effect is permitted after the approved budget is exhausted.
9. Audit persistence failure — behavior is fail-closed where the required security/audit guarantee cannot be established.
10. Retry after revocation — a new attempt is denied.

Concurrency claims require tests against the actual supported PostgreSQL transaction and locking behavior, not only mocks or in-memory simulations.

## 4. Founder decision D7 — experimental capacity baseline

The Founder approved the following values as an **experimental baseline for measurement only**, not as production limits or production policy.

| Parameter | Experimental value |
|---|---:|
| Concurrent operations per runtime | 64 |
| Queue capacity | 128 |
| Admission wait | 2 seconds |
| Execution deadline | 30 seconds |
| Child activity depth | 16 |
| Aggregate child activity time | 60 seconds |

### 4.1 Measurement requirements

Before any production proposal, the experimental baseline must be load-tested and accompanied by measured evidence for:
- CPU and memory utilization;
- latency distributions, including tail latency;
- queue depth, queue wait, and rejection behavior;
- throughput and concurrency under representative workloads;
- timeout, cancellation, and failure behavior;
- recovery behavior after process interruption and dependency failure;
- resource cleanup and absence of unbounded work after caller timeout.

The report must include workload shape, environment, runtime version, test duration, sample size, raw results or reproducible artifacts, and known limitations.

### 4.2 Explicit limitation

These values are not approved production limits. Production values require a separate evidence-based proposal and explicit Founder approval. The baseline does not authorize implementation, schema changes, migrations, merge, release, deployment, or runtime activation.

## 5. Cross-cutting architecture requirements

The following requirements apply to the Stage 4 protected-operation design and its integration boundaries.

### 5.1 Trusted identity and authorization

- A protected operation must derive its actor/principal from a trusted authentication boundary, not from caller-supplied identity fields.
- Tenant and membership context must be established by trusted server-side composition.
- Current membership and permission must be checked for every attempt before idempotency resolution or protected execution.
- Authorization must fail closed when identity, membership, permission, or authoritative state cannot be established.
- Positive authorization caching must not allow stale grants to survive revocation.

### 5.2 Idempotency and logical operation identity

- Client idempotency tokens must be scoped to the authenticated principal, tenant, operation, and canonical request fingerprint.
- A stable internal logical operation identifier must correlate retries of the same logical request.
- Each execution attempt must have a distinct execution/invocation identifier.
- Duplicate suppression must be durable and correct across process restarts and multiple runtime instances; in-process maps alone are insufficient.
- Reuse of an idempotency token with a different canonical request must be rejected.
- Unknown outcomes must enter a resolution/reconciliation path and must not trigger blind re-execution of writes, deletes, or external effects.

### 5.3 Transactional integrity and audit

- State transitions that must be atomic must share a clearly defined transaction boundary and authoritative database connection.
- Audit evidence required for a protected transition must be durable and transactionally consistent with that transition, or the design must explicitly document and prove an equivalent guarantee.
- An adapter that opens an independent connection/transaction cannot be assumed to participate in the caller's transaction.
- Audit failure behavior, retention, access control, and tamper-evidence must be specified.
- Database ownership, grants, schema/search-path behavior, connection lifecycle, and transaction ownership must be reviewed.

### 5.4 Capability and execution boundaries

- Handlers receive only the narrow capability required for the approved operation.
- Capabilities and execution context must be immutable for the lifetime of an admitted attempt.
- Cancellation and timeout semantics must distinguish caller wait timeout from actual handler termination.
- Non-cooperative handlers and child activities must remain bounded and observable.
- Shutdown/drain must account for admitted operations, active handlers, child activities, and unresolved outcomes.

### 5.5 Tenant and data isolation

- Tenant scope must be issued by trusted composition, not accepted as an unchecked caller assertion.
- Data access must enforce tenant and actor scope at the appropriate boundary.
- Memory/data persistence, encryption, deletion, retention, and audit requirements must be explicit before production use.
- In-memory or process-local stores are not durable production substitutes.

## 6. Closure criteria and tracked findings

The following findings remain closure gates unless direct, current repository evidence demonstrates otherwise.

| Finding | Severity | Closure evidence required |
|---|---|---|
| CF-01 — Transaction-aware audit integration | High | Demonstrate one authoritative PostgreSQL connection/transaction for all transitions requiring atomic audit; verify failure and rollback behavior. |
| CF-02 — Trusted principal and ingress wiring | High | Trace authenticated ingress through principal construction, tenant/membership resolution, authorization, and server composition. |
| CF-03 — PostgreSQL serialization proof | High | Document and test exact isolation/locking strategy under real concurrent transactions, including race and crash cases. |
| CF-04 — D6-B contract completion | High | Define deadline/budget semantics, durable states, unknown-outcome resolution, and pass the D6-B acceptance scenarios. |
| CF-05 — D7 production evidence | Medium | Produce reproducible load/recovery measurements and a separate production-limit proposal; experimental values alone do not close this item. |
| CF-06 — Independent audit | High | Independent reviewer records exact source/base SHAs, reviewed paths, test evidence, findings, limitations, and disposition. |

A finding may be closed only with direct evidence, exact repository references, and a recorded rationale. A design statement or passing isolated unit test is not sufficient evidence for a repository-wide or production-readiness claim.

## 7. Required independent audit package

The independent audit must:
- record the exact repository, branch, base SHA, head SHA, and reviewed commit;
- inspect the complete relevant diff and trace critical paths into their callers and composition roots;
- verify database transaction ownership, connection reuse, locking, isolation, grants, and schema behavior;
- inspect retry/idempotency behavior across restarts and concurrent runtime instances;
- examine crash windows before and after commits and before/after external effects;
- verify timeout, cancellation, shutdown, child-activity, and resource-cleanup semantics;
- run or inspect reproducible tests against real PostgreSQL for concurrency-sensitive claims;
- report passing checks, failing checks, skipped checks, and unavailable evidence separately;
- explicitly identify conflicts of interest and any areas the reviewer previously designed or authored.

The independent reviewer must critically reassess prior design decisions rather than treating earlier design authorship or prior approval as proof.

## 8. Stage 4 exit conditions

Stage 4 may be considered architecturally closed only when:
1. the decision contracts and unresolved values are explicitly documented;
2. CF-01 through CF-06 have evidence-backed dispositions;
3. critical security, transaction, concurrency, idempotency, and recovery properties are verified against the actual implementation;
4. the independent audit package is complete and findings are dispositioned;
5. the Founder has reviewed the resulting evidence and explicitly approved the next gate.

Even then, implementation or operational actions require their own explicit authorization where applicable.

## 9. Deferred decisions register

At minimum, the following remain open unless separately decided and recorded:
- immutable deadline and budget values for D6-B;
- precise PostgreSQL isolation/locking and transaction implementation;
- durable operation-state model and unknown-outcome reconciliation details;
- production capacity limits derived from D7 experiments;
- audit retention, access, and tamper-evidence policy;
- tenant identity, membership lifecycle, and revocation propagation details;
- data/memory persistence, encryption, retention, and deletion policy;
- operational SLOs, alert thresholds, and recovery objectives.

No default value should be inferred for an open decision.

## 10. Final authority statement

This document records architectural decisions and acceptance criteria only. It does not authorize code changes, database migrations, schema changes, production configuration changes, external side effects, merge, release, deployment, or runtime activation.

**Implementation Gate: CLOSED.**

**Operational Authorization: NOT GRANTED.**
