# Stage 4 — H-01, H-02, and D6 Technical Decision Brief

**Status:** Decision-support proposal only. No owner decision is made by this document.  
**Relationship:** PR #107 is a parallel companion design document to PR #106. Both are based on the exact PR #104 head `ffe90b98325a979fec5564035ac0bcb245116b73`. PR #105 is the independent-audit handoff/index, not a parent of either document.  
**Scope:** Compare implementation patterns for (1) non-forgeable trusted authority in H-01, (2) PostgreSQL admission/revocation serialization in H-02, and (3) the owner decision required for D6 admitted-but-not-started work.

## 1. Executive summary

PR #106 correctly defines the required security properties and acceptance tests, but intentionally leaves implementation choices open. This brief compares viable approaches and identifies their trade-offs without selecting a provider, lock mode, isolation level, schema, numeric limit, or D6 policy.

**No finding is closed by this document.** H-01 and H-02 remain open and blocking. D6 remains an owner decision. The independent audit stop in PR #103 remains mandatory before any DDL, migration, schema change, or runtime implementation.

| Topic | Main choices compared | What is still required |
|---|---|---|
| H-01 trusted authority | Closure-private runtime capability; narrow operation-scoped capability; TypeScript-only brand | Choose a runtime provenance mechanism and prove untrusted callers/modules cannot mint or alter authority |
| H-02 serialization | Pessimistic row-lock protocol; optimistic version/CAS; SERIALIZABLE transactions; advisory locks | Select one concrete protocol after schema/source review and prove it with PostgreSQL race tests |
| D6 pending effect | Admission-commit wins; effect-start-authorization-commit wins | Owner explicitly chooses when revocation prevents a not-yet-started effect |

## 2. Constraints carried forward

This brief preserves the existing owner-approved D1–D8 policy baseline and the H-01/H-02 contract in PR #106:

- Authentication establishes a verified principal from validated issuer + subject; provider selection remains open.
- The server-side membership registry is authoritative.
- Tenant selectors and caller-supplied identity fields are not authority.
- Every protected attempt/retry authenticates and checks current authorization before idempotency lookup.
- Registry uncertainty fails closed before a new effect.
- Client idempotency token, logical operation ID, and per-attempt execution ID remain distinct.
- Admission, scoped idempotency mapping, and initial durable audit are one atomic Unit of Work.
- No database lock is held during the memory effect.
- Later attempts after revocation are denied under D8.
- An already-admitted attempt may finish only within an enforceable D6 deadline and bounded execution budget.
- No blind replay, replacement logical ID, or caller-side recovery bypass.
- PostgreSQL local/self-hosted and synthetic-only test data remain the current Stage 4 direction.

## 3. H-01 — Runtime provenance options for trusted authority

### 3.1 Security property to achieve

The security boundary is not merely that a TypeScript type has a special name. The runtime must be able to distinguish an authority object issued by the trusted authentication/authorization composition from an object assembled by a request handler, feature module, test fixture, or ordinary caller.

Required properties:

1. Only the trusted composition root can issue authority.
2. A caller cannot gain authority by supplying `actorId`, tenant ID, role, permission, or a structurally similar object.
3. Authority cannot be changed after issuance.
4. Sensitive Core/adapter entry points verify provenance at runtime, not only at compile time.
5. The context carries the minimum scope necessary: verified principal, tenant, membership generation/version, operation definition/action, and relevant request/operation correlation.
6. Authority is process-local and short-lived unless a separately designed authenticated cross-process protocol exists. It must not be serialized and trusted in another process.
7. Revocation and retry rules still require fresh online authorization; possession of an old context is not a permanent grant.

### 3.2 Option A — Closure-private WeakMap/WeakSet capability registry

**Pattern:** A small trusted module keeps a private `WeakMap` or `WeakSet` in its closure. Only a non-exported or tightly scoped factory inside the trusted composition path can register a newly created context/capability. Sensitive entry points check the exact object identity against that private registry before accepting it. The issued object is frozen, and nested data is copied into immutable primitive snapshots or otherwise protected from mutation.

**Strengths**
- Runtime provenance is based on object identity held in a private closure, not a caller-controlled property.
- A caller cannot create a valid entry merely by copying fields or using a TypeScript cast.
- The registry does not keep otherwise unreachable context objects alive.
- The factory and validator can remain private to a narrow composition module.

**Limitations / risks**
- It is an in-process capability only; it does not cross workers, processes, serialization, or restart boundaries.
- Any code that obtains a valid capability can exercise the authority represented by it; least privilege and narrow lifetime still matter.
- A broad exported factory, validator, or generic authority constructor would defeat the boundary.
- A shallow `Object.freeze` does not freeze nested objects; nested mutable references must not be retained.
- This mechanism does not replace authentication, registry checks, deadlines, or per-attempt authorization.

**Evidence needed**
- Source trace showing the factory and registry are inaccessible to untrusted callers/modules.
- Tests proving copied/forged objects, proxies, prototype manipulation, TypeScript casts, and caller-supplied fields are rejected.
- Tests proving mutation of source objects after issuance cannot change the authority snapshot.
- Tests proving expired/revoked/incorrectly scoped capabilities cannot authorize a different operation.
- Import/export boundary review and runtime tests at the actual protected entry point.

### 3.3 Option B — Narrow operation-scoped object capability

**Pattern:** Rather than pass a general-purpose authority context, the trusted composition creates a capability exposing only a small set of permitted operations for one verified principal, tenant, resource, and action. The capability is bound to the operation scope and validated by a private runtime provenance mechanism. Core does not receive a generic authority-construction function or database handle.

**Strengths**
- Follows least privilege: code receives only the action it needs, not a general permission bag.
- Reduces accidental confused-deputy risks where a generic context is reused for another resource or action.
- Can make invalid operations unrepresentable at the public API boundary.
- Easier to reason about if the capability is short-lived and scoped to one logical operation/execution.

**Limitations / risks**
- More API surface and potentially many capability variants as operations grow.
- A capability is still a bearer object: code that receives it may use it within its allowed scope.
- If the capability delegates to broad methods or exposes a generic executor, the least-privilege benefit disappears.
- It still needs a private runtime issuance/validation mechanism; a public constructor or structural TypeScript interface alone is insufficient.
- Retry and idempotency semantics must remain outside the capability's ability to mint a new logical operation.

**Evidence needed**
- A complete operation/action-to-capability map.
- Tests that a read capability cannot write/delete, a tenant-A capability cannot access tenant B, and one resource scope cannot be widened.
- Tests that a module cannot mint, clone, or mutate capabilities.
- Source review proving capability methods do not expose SQL clients, raw credentials, or unrestricted Core access.

### 3.4 Option C — TypeScript branded/nominal type only

**Pattern:** Add a private-looking brand property or unique symbol to the TypeScript type and require that type in function signatures.

**Strengths**
- Low implementation complexity.
- Improves compile-time ergonomics and catches accidental misuse in ordinary typed code.
- Can complement a real runtime capability mechanism.

**Limitations / risks**
- TypeScript types are erased at runtime.
- Casts, JavaScript callers, deserialization, `any`, tests, and structurally compatible objects can bypass compile-time checks.
- A discoverable symbol/property on an object is not proof of trusted issuance.
- Does not establish which server component authenticated the principal or checked membership.

**Assessment:** Not sufficient as the security boundary. It may be used as a supplementary developer aid only, never as the sole H-01 control.

### 3.5 Comparison

| Criterion | Option A: private registry | Option B: narrow capability | Option C: TS brand only |
|---|---|---|---|
| Runtime provenance | Strong when factory/registry remain private | Strong only with a private runtime issuer/validator | None by itself |
| Least privilege | Depends on context fields | Strongest API-level scope | Depends on ordinary API |
| Cross-process | No; requires a new authenticated protocol | No; requires a new authenticated protocol | No security guarantee |
| Complexity | Moderate | Moderate to high | Low |
| Primary failure mode | Factory/validator accidentally exposed; context over-scoped | Capability too broad or leaked | Compile-time-only check mistaken for security |
| Suitable as sole H-01 control | Potentially, after proof | Potentially, after proof | No |

**Decision prompt for owner:** Should the implementation use a private runtime capability registry as the provenance foundation, and should downstream APIs receive a narrow operation-scoped capability rather than a general authority context? This is a proposed direction, not an approved decision.

### 3.6 H-01 minimum proof suite

At minimum, test the actual runtime boundary for:

- forged plain object with matching fields;
- TypeScript cast / JavaScript caller;
- copied context and prototype manipulation;
- attempted mutation of top-level and nested fields;
- module importing internal factory/validator;
- caller-supplied `actorId` disagreeing with verified principal;
- tenant substitution and resource/action widening;
- reuse after revocation or after the operation's permitted lifetime;
- use from a different process or after serialization (must reject unless a separately authenticated protocol is designed);
- authority absent, malformed, or created by a non-trusted composition path.

Passing these tests is necessary but not sufficient: exact-head source review must also confirm the trust boundary and module export graph.

## 4. H-02 — PostgreSQL admission/revocation serialization options

### 4.1 Common requirements for every option

Regardless of the selected technique:

- Admission and every operation that can change authorization-relevant state must participate in the same documented serialization protocol.
- The protocol must cover tenant lifecycle, membership state/generation, role assignments, and permission changes that affect the decision.
- The initial idempotency mapping, admission record, and durable initial audit fact must commit in one transaction on one checked-out connection.
- A failed/unknown transaction must never start the effect.
- A retry after a confirmed rollback starts from fresh authentication and authorization.
- A retry after an unknown COMMIT resolves the same scoped logical operation; it does not mint another ID.
- No DB lock is held while a memory effect runs.
- Lock/serialization errors, timeouts, and pool exhaustion fail closed.
- The implementation must be tested against real disposable PostgreSQL, not only mocks.

### 4.2 Option A — Pessimistic row-lock serialization

**Pattern:** Use authoritative rows as serialization points. Admission acquires a lock that conflicts with updates to membership/authorization state and retains it until the complete admission/idempotency/audit tuple commits. Revocation and role/lifecycle changes acquire conflicting locks in the same canonical order, update the state/version, and append their audit event atomically.

Possible building blocks to evaluate (not selected here):
- tenant row before membership row, using one canonical order;
- a membership row as the per-principal/per-tenant serialization gate;
- a membership authorization-version increment for every relevant permission change;
- permission/role rows read only after the serialization gate is acquired;
- immutable/versioned global role-permission definitions, or an explicit version row if they can change at runtime.

**Strengths**
- Direct and explainable ordering between admission and revocation.
- The database lock itself blocks the competing transition until the first transaction commits or rolls back.
- Can allow multiple admissions to share compatible locks while conflicting with membership updates, depending on the exact row-lock mode.
- Often easier to test with deterministic transaction barriers than an application-only mutex.

**Limitations / risks**
- Correctness depends on every authorization-changing path taking the same locks in the same order. A forgotten admin path breaks the proof.
- Lock order must include all relevant rows; role changes and tenant suspension cannot bypass the membership gate.
- Long transactions increase contention; transaction work must remain bounded and database-only.
- Under MVCC, snapshot timing matters. The exact isolation level and sequence of locking/read statements must be reviewed; an isolation label alone is not a proof.
- Deadlocks and lock timeouts remain possible and need bounded fail-closed handling.

**Evidence needed**
- Concrete DDL, constraints, lock statements, and exact transaction sequence.
- A lock-order table for admission, revoke, suspend, role-change, tenant-close, and reactivation.
- Tests with barriers for both possible commit orders, concurrent role changes, deadlock injection, and lock timeout.
- A proof that the authorization facts used by admission are read consistently after acquiring the serialization gate.
- A repository-wide trace showing no other mutation path bypasses the gate.

### 4.3 Option B — Optimistic version/CAS protocol

**Pattern:** Every authorization-relevant state has a monotonically changing version/generation. Admission conditionally claims/records against the expected active version; revocation and role changes advance that version. A failed compare-and-swap means the decision is stale and the transaction must restart from a fresh snapshot.

**Strengths**
- Makes authorization version explicit in the admission record and audit evidence.
- Can reduce lock duration or avoid holding broad locks while reading related data.
- Provides clear stale-decision detection and supports evidence-based reconstruction.
- Useful when the data model already has a reliable aggregate version row.

**Limitations / risks**
- A CAS on one row is insufficient if permission facts live in multiple rows and are not covered by the same aggregate version.
- Every authorization-relevant mutation must advance the correct version atomically.
- Concurrent updates may cause retry storms; retry count and total retry time must be bounded.
- The protocol can be subtly wrong if the version check and admission tuple are not committed atomically.
- It may still require row locks internally; optimistic does not mean lock-free.

**Evidence needed**
- Definition of the aggregate authorization version and exactly which writes increment it.
- SQL predicates/RETURNING behavior for compare-and-swap and the complete atomic transaction.
- Tests for stale version, concurrent revocation, concurrent role change, retry exhaustion, and unknown commit.
- Proof that no authorization-relevant field can change without advancing the version.

### 4.4 Option C — SERIALIZABLE transactions with bounded retry

**Pattern:** Execute authorization reads, idempotency claim, admission, and audit writes in a PostgreSQL SERIALIZABLE transaction. Treat serialization failures as a request to restart the entire transaction from fresh authentication/authorization, within a bounded retry policy.

**Strengths**
- Database detects a class of read/write dependency anomalies that weaker isolation may permit.
- Can reduce the need to manually reason about some predicate races.
- Provides a clear database-enforced failure signal when a serialization anomaly is detected.

**Limitations / risks**
- SERIALIZABLE does not eliminate the need to understand constraints, predicates, transaction boundaries, or retry behavior.
- Transactions may abort under legitimate concurrency; retries can increase latency and load.
- Every retry must restart the full authorization decision, not just the final insert.
- It does not solve a split transaction across independent pools/connections.
- It does not define the D6 effect-start boundary or make application handlers cancellable.

**Evidence needed**
- Exact SERIALIZABLE transaction code and complete retry loop.
- PostgreSQL integration tests for serialization failures and bounded retry exhaustion.
- Proof that the idempotency/admission/audit tuple is atomic and that no effect begins before confirmed commit.
- Load/concurrency tests showing retry behavior remains within the approved D7 budget.

### 4.5 Option D — Transaction-scoped advisory locks

**Pattern:** Acquire PostgreSQL transaction-scoped advisory locks derived from a stable tenant/principal or membership key before reading authorization state and writing the admission tuple. Revocation and all authorization mutations must acquire the same lock.

**Strengths**
- Can serialize a logical authorization scope even when no natural single row exists.
- Transaction-scoped locks release automatically on commit/rollback.
- Can be useful as an additional coordination mechanism for a multi-row authorization aggregate.

**Limitations / risks**
- Correctness is entirely cooperative: every writer must know and acquire the same advisory lock.
- Hash/key derivation collisions or inconsistent key construction can cause unintended contention or missed serialization if implemented incorrectly.
- Advisory locks are not automatically enforced by foreign keys, row constraints, or ordinary table updates.
- An unreviewed admin script or alternate writer can bypass the protocol.
- They do not replace consistent reads, uniqueness constraints, or atomic UoW design.

**Evidence needed**
- Canonical, collision-aware lock-key derivation and namespace allocation.
- Complete inventory of all mutation paths and proof each acquires the lock.
- Tests for lock acquisition ordering, concurrent writers, transaction rollback, and bypass attempts.
- A clear justification for why row-based serialization is insufficient or less safe.

### 4.6 Comparison

| Criterion | A: row locks | B: version/CAS | C: SERIALIZABLE | D: advisory locks |
|---|---|---|---|---|
| Explicit serialization point | Authoritative row(s) | Versioned aggregate row | Database serialization graph | Logical lock key |
| Main correctness dependency | All writers share lock order | All relevant writes bump version | Full transaction + correct retry | Every writer cooperates |
| Predicate/multi-row changes | Requires aggregate gate or full lock set | Requires complete version coverage | Database detects supported anomalies | Requires common lock key plus consistent reads |
| Contention behavior | Waits on conflicting rows | Conflicts/retries | Serialization abort/retry | Waits on logical lock |
| Bypass risk | Mutation path omits row lock | Mutation path omits version bump | Work occurs outside transaction | Writer omits advisory lock |
| Operational complexity | Moderate | Moderate to high | High under contention/retry | Moderate to high |
| Standalone sufficiency | Only with complete lock coverage and proof | Only with complete version coverage and proof | Only with atomic transaction and tested retry | Not preferred as sole authority mechanism |

**Evaluation direction, not a decision:** begin the implementation design review with row-lock serialization and a versioned membership aggregate as candidate patterns because they can be tied directly to authoritative rows and lifecycle history. Compare against SERIALIZABLE using the actual schema. Do not select lock modes or isolation level until the independent audit checkpoint is passed and the schema/transaction proof is reviewed. Advisory locks should not be the sole control unless a concrete reason and complete writer inventory justify them.

### 4.7 H-02 minimum proof suite

Use deterministic barriers and real PostgreSQL transactions to prove both serialization orders:

1. Revocation commits before admission: admission denied, no mapping/admission/audit tuple, no effect.
2. Admission commits before revocation: one complete tuple, then revocation; continuation follows the owner-selected D6 rule.
3. Admission waits on revocation: after wait, it observes the committed state/version and denies.
4. Revocation waits on admission: it commits only after the complete admission tuple commits or rolls back.
5. Concurrent role changes do not produce mixed permission snapshots.
6. Concurrent duplicate tokens converge to one logical ID and one complete tuple.
7. Same scoped token with different fingerprint fails without creating a second operation.
8. Deadlock/serialization failure retries the entire transaction from a fresh authorization snapshot, within bounded retry/time.
9. Lock timeout and pool exhaustion fail closed.
10. COMMIT acknowledgement loss does not start an effect and resolves the same operation.
11. Crash before commit leaves no partial tuple.
12. No effect starts before confirmed commit.
13. No DB lock remains held during effect execution.
14. Every lifecycle/admin mutation path participates in the serialization protocol.
15. After revocation, a new attempt/retry is denied before idempotency lookup.

## 5. D6 owner decision — when may a pending admitted effect start?

### 5.1 The unresolved case

An operation may have a committed authorization admission, idempotency mapping, and initial audit record, while its memory effect has not yet started. Revocation may commit during that gap.

D6 currently says an attempt authorized before revocation may finish within a strict deadline and bounded execution budget. It does not unambiguously state whether an admitted-but-not-started effect may begin after revocation.

Two coherent policies are presented below. The owner must choose one; implementation must not infer the answer.

**Important policy boundary:** Option B may be stricter than a broad reading of the already approved D6 statement that an attempt authorized before revocation may finish. If the owner selects Option B, the owner must explicitly clarify/amend the D6 policy record so that authorization to reserve/admit work is distinguished from permission to begin the effect. It must not be introduced as an implementation detail or inferred from the current wording.

### 5.2 Option A — Admission-commit wins

**Rule:** Once the complete admission tuple commits, the operation is considered admitted before revocation. Its effect may start after a later revocation, but only within the original immutable deadline and execution budget. A new request or retry after revocation is still denied before idempotency lookup.

**Ordering:**
- Admission tuple commit first → the admitted operation retains its bounded right to begin/continue.
- Revocation commit first → no admission is allowed.
- Effect start after the deadline/budget → prohibited.
- No lease renewal, new logical ID, or blind replay.

**Benefits**
- One principal linearization point: admission commit.
- Fewer lifecycle states and no second authorization gate immediately before effect start.
- Queue/scheduler delay can be tolerated within the immutable admission window.
- Closely matches a broad reading of “already admitted before revocation may finish.”

**Costs / risks**
- A not-yet-started operation may still create a new memory effect after the member has been revoked.
- If the operation is delayed in a queue, it can begin noticeably later than revocation, although still within the original bound.
- The deadline/budget must include queue wait and effect execution, not just handler runtime.
- The policy may be less intuitive for sensitive delete/write actions.

**Required safeguards**
- Immutable admission timestamp, deadline, and remaining budget.
- Queue wait consumes the same bounded deadline/budget.
- Scheduler/worker validates the same logical operation and cannot mint or renew admission.
- New caller retries after revocation remain denied before idempotency lookup.
- The effect-start boundary rejects expired/exhausted admissions.
- Audit records clearly distinguish admission from actual effect start.

### 5.3 Option B — Effect-start-authorization-commit wins

**Rule:** Admission alone does not grant permission to start a future effect after revocation. Immediately before the first effect, a short database transaction serializes an explicit `EFFECT_START_AUTHORIZED` transition against revocation. If revocation commits first, the effect must not start. If `EFFECT_START_AUTHORIZED` commits first, the handler may subsequently be invoked; any resulting effect remains subject to the immutable deadline and budget. The commit alone does not establish that invocation or effect execution occurred.

**Ordering:**
- Admission commit first, then revocation commit, then effect-start authorization attempt → authorization denied; handler must not be invoked.
- Admission commit first, then `EFFECT_START_AUTHORIZED` commit, then revocation commit → the handler may subsequently be invoked; the commit alone does not establish invocation or effect execution, and any resulting effect remains within the original bound.
- Revocation commit before admission → admission denied as today.
- New request/retry after revocation → denied before idempotency lookup.

**Benefits**
- Revocation prevents effects that have not actually begun.
- Distinguishes “reserved/admitted” work from an effect that has crossed its execution boundary.
- Better aligns revocation with preventing new writes/deletes after access is removed.

**Costs / risks**
- Requires an additional durable state transition and transaction before the effect.
- Adds another commit/unknown-ack failure point; an ambiguous effect-start-authorization commit must be resolved using the same operation record and must not blindly invoke the handler.
- Requires an explicit operation state machine, worker/restart handling, and audit events for admitted, started, expired, and revoked-before-start states.
- More database round trips and contention; the extra transaction must be included in D7 latency/pool budgets.
- The exact semantics of a process crash immediately after `EFFECT_START_AUTHORIZED` commit but before the handler begins must be defined conservatively. A restart must not blindly replay a write/delete.

**Required safeguards**
- A transaction-aware `ADMITTED → EFFECT_START_AUTHORIZED` transition that conflicts with the same revocation serialization gate.
- Handler invocation may proceed only after confirmed `EFFECT_START_AUTHORIZED` commit; that commit is authorization evidence, not proof of invocation.
- Unknown commit acknowledgement is resolved against the same operation ID; no duplicate start.
- A crash after the start marker but before the effect leaves an unresolved outcome requiring evidence-based recovery, not automatic replay.
- Deadline/budget is immutable from original admission; effect-start transition cannot renew it.
- Every retry by the caller still reauthenticates and authorizes before operation lookup.

### 5.4 Comparison and decision prompt

| Criterion | Option A: admission wins | Option B: effect-start-authorization wins |
|---|---|---|
| Revocation blocks pending not-yet-authorized work | No, if admission committed first and its bound remains valid | Yes, if revocation commits before `EFFECT_START_AUTHORIZED` |
| Linearization points | Admission commit | Admission commit plus effect-start-authorization commit |
| State-machine complexity | Lower | Higher |
| Extra DB transaction before effect | No | Yes |
| Unknown-ack points | Admission commit | Admission and effect-start-authorization commits |
| Queue delay | Allowed only within original deadline/budget | Pending work can be denied by later revocation |
| Crash after start marker | Same unresolved effect boundary still needs care | Explicit unresolved state; never blind replay |
| Security posture | More permissive to already admitted work | More restrictive for effects not yet started |

**Owner decision required:**

- **A — Admission-commit wins:** a committed admission may begin its effect after a later revocation, only within the original immutable deadline/budget.
- **B — Effect-start-authorization-commit wins:** a committed admission that has not crossed the durable effect-start gate must not begin its effect after revocation.
- **Other:** owner-defined rule, with equivalent precision for commit ordering, retries, crashes, and audit.

No default is selected. Silence or “continue” is not approval.

## 5.5 Required precision for the Option B state machine

The durable transition name is **`EFFECT_START_AUTHORIZED`**, not `EFFECT_STARTED`. It records that the database serialization gate authorized this attempt to cross the effect-start boundary. It does **not** prove that the handler was invoked, that execution began, or that a memory effect occurred.

The implementation and audit model must keep these facts distinct:

1. `ADMITTED`: the atomic admission/idempotency/initial-audit tuple committed.
2. `EFFECT_START_AUTHORIZED`: the short transaction serialized against revocation and committed permission for this execution attempt to proceed.
3. `HANDLER_INVOKED`: an in-process observation that the handler call was made; this cannot be made atomic with the PostgreSQL commit.
4. `EFFECT_OUTCOME_KNOWN` or `EFFECT_OUTCOME_UNKNOWN`: evidence-based classification of the actual effect outcome.

A crash after `EFFECT_START_AUTHORIZED` commits but before the handler invocation leaves an **unresolved** operation. Recovery must not infer that the effect happened or did not happen, and must not automatically invoke the handler again. It requires evidence-based, platform-owner-controlled recovery under D7/D4; no blind replay.

Option B therefore guarantees only that the durable authorization gate won the serialization race against revocation. It cannot guarantee that the handler physically began before revocation, because the database commit and in-process invocation are not one atomic event. If the required policy is literally “no handler invocation may begin after revocation commits,” this design needs a separately reviewed execution-fencing mechanism; a pre-call marker alone cannot prove that property.

## 5.6 CAS, SERIALIZABLE, row-lock, and advisory-lock precision

- **CAS:** Define one authoritative authorization aggregate/version for the exact tenant/principal/membership scope. Admission must perform a conditional write against the expected active version (for example, a guarded version update/claim) and persist idempotency, admission, and initial audit in the same UoW transaction. Revocation and every authorization-relevant mutation must contend on or advance that same aggregate version atomically. A read-then-insert sequence without a conditional write is not CAS. If permissions span multiple rows, all such facts must be covered by the aggregate version or an equivalent proven serialization protocol. A writer that bypasses the version gate invalidates the proof.
- **SERIALIZABLE:** A serialization failure (SQLSTATE `40001`) requires retrying the **entire** transaction from a fresh authentication/authorization snapshot, including idempotency/admission/audit consistency checks. Retry count and total time must be bounded by owner-approved D7 limits. Never retry only the final write, reuse a stale allow decision, or begin an effect before a confirmed commit. Retry exhaustion fails closed.
- **Row locks:** Exact lock modes, statement order, isolation level, relation order, and all writer paths remain unselected pending concrete schema/source review. Document a canonical lock order covering admission, revoke, suspend, tenant close, role/permission changes, and reactivation. Tests must prove both commit orders and fail-closed deadlock/lock-timeout behavior.
- **Advisory locks:** A hash collision between distinct logical keys ordinarily causes unnecessary contention, not lost mutual exclusion. The dangerous cases are inconsistent key derivation/namespace for the same aggregate, or any writer that omits the agreed advisory lock. Because PostgreSQL does not force every writer to participate, advisory locks alone are not a sufficient authority boundary unless all mutation paths are proven to use the exact same key protocol.

These clarifications do not select a protocol or close H-02. They define evidence required before any option can be treated as an implementation-ready design.

## 6. Cross-dependencies and implementation implications

These decisions cannot be implemented independently:

- H-01 authority provenance determines who may request admission and which verified identity is bound into the admission tuple.
- H-02 serialization determines whether the admission's authorization facts remain ordered against revocation and permission changes.
- D6 determines whether a committed admission is sufficient to start an effect or a second durable gate is required.
- D7 must budget the extra transaction/queue wait/retry behavior if Option B is selected.
- Idempotency and audit must preserve one logical operation across admission, effect-start, effect outcome, and unknown acknowledgements.
- No database locks may be held while the memory effect runs.
- Neither policy can promise exactly-once effects unless the underlying memory-effect boundary independently provides that guarantee; this brief makes no exactly-once claim.

## 7. Owner decisions requested — no automatic approval

Please decide only after reviewing the trade-offs. Each item is independent and requires explicit owner approval:

| ID | Decision requested | Options |
|---|---|---|
| H01-A | Runtime provenance foundation | Private runtime capability registry; another demonstrated unforgeable in-process mechanism; reject TS brand-only |
| H01-B | Downstream authority shape | General immutable scoped context; narrow operation-scoped capability; combined approach |
| H02-A | Primary PostgreSQL serialization | Pessimistic row locks; optimistic version/CAS; SERIALIZABLE; justified hybrid |
| H02-B | Membership/authorization aggregate | Identify the authoritative serialization row/version and every mutation path that must participate |
| H02-C | Locking/isolation/retry details | Defer until concrete schema and independent audit; no values assumed here |
| D6 | Admitted-but-not-started effect | Option A; Option B; owner-defined alternative |

**Approval boundary:** No choice in this table is approved by creating or reviewing this document. Owner approval of a policy does not itself authorize DDL, migration, runtime code, merge, release, or deployment.

## 8. Required review sequence

1. Keep PR #106 and this proposal Draft/unmerged.
2. Have Hanieh review this brief for technical correctness, missing edge cases, and consistency with PRs #96–#106. She must not convert a comparison into an owner decision.
3. Present the D6 choice and any H-01/H-02 architecture choices requiring owner authority separately and obtain explicit decisions.
4. Preserve the independent security/architecture audit checkpoint in PR #103. No DDL, migration, schema change, or runtime implementation until the independent audit report is recorded and the owner provides a separate, explicit go-ahead for a named implementation slice.
5. After the audit gate, prepare a concrete schema/transaction/effect-boundary design with exact SQL, lock order, grants, failure semantics, and PostgreSQL tests for independent review before implementation.

## 9. Scope and non-authorization

- Documentation only; this brief adds no application code, SQL, schema, migration, test fixture, workflow, dependency, configuration, or credential.
- No tests or CI were run or are claimed.
- No authentication provider, PostgreSQL lock mode, isolation level, schema, numeric deadline, budget, or retry value is selected.
- No D6 choice is made.
- H-01 and H-02 remain open and blocking.
- No D6/D7 conformance or production-readiness claim is made.
- No DDL, migration, runtime implementation, merge, release, deployment, or production use is authorized.
- `main` remains untouched.
