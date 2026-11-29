# Stage 4 H-01 / H-02 — Trusted Principal and Admission/Revocation Contract

**Status:** Design addendum only. Not an implementation approval, schema freeze, authentication-provider selection, or D6 conformance claim.  
**Scope:** H-01 (trusted identity boundary) and H-02 (admission/revocation serialization).  
**Design baseline:** PRs #96–#104 form the preceding design sequence; this document (#106) and the companion decision brief (#107) are parallel follow-up documents based on the exact PR #104 head. PR #105 is the independent-audit handoff/index, not a parent of either document.

## 1. Purpose and disposition

The independent AI review identified two high-severity blockers:

- **H-01:** the inspected Core integration accepts a caller-supplied `actorId`; the inspected server composition does not construct Core with a verified principal or authoritative tenant registry.
- **H-02:** the design requires admission to serialize against membership revocation, but the concrete database locking/isolation protocol and executable concurrency proof do not yet exist.

This addendum converts the existing owner-approved policy into a precise, testable contract. It does not choose an identity provider, finalize SQL identifiers, select a PostgreSQL isolation level, set D6/D7 numeric values, or authorize implementation.

**Disposition:** H-01 and H-02 remain **OPEN / BLOCKING** until the acceptance evidence in this document is implemented and independently reviewed. A documentation update alone does not close either finding.

## 2. Binding decisions and constraints

The following are carried forward without modification:

- The server-side membership registry is authoritative for tenant membership and application permissions.
- Authentication establishes a stable principal from validated issuer + subject. Provider selection and principal lifecycle remain open.
- A tenant identifier from a route, header, or body is only a selector; it does not grant authority.
- Every protected attempt, including every retry, authenticates and performs an online membership/permission check before idempotency lookup.
- Registry failure, timeout, inconsistent state, or authorization uncertainty fails closed before a new memory effect.
- D1–D8 remain the owner-approved v1 policy baseline.
- Roles are fixed platform-defined roles; read, write, and delete remain independently enforceable; audit and recovery are separate capabilities.
- Revocation denies later attempts. A previously admitted attempt may finish only within a strictly enforced operation deadline and bounded execution budget.
- Unresolved operation state is retained; no blind replay, replacement logical ID, or caller-side recovery bypass is allowed.
- PostgreSQL remains local/self-hosted for this stage; fixtures remain synthetic only; no production credentials or real user data.

## 3. Source baseline and evidence boundary

The source findings below are pinned to the exact inspected snapshot, not asserted as a repository-wide absence proof.

| Source | Commit / blob | Relevant evidence |
|---|---|---|
| `src/server.ts` | commit `08e17e47d038a28a9d4140c7461490acf79f904c`; blob `cdc11d6554e28a43702c5cca7d9cc663851cfe6a` | Constructs `new CoreEngine()` without auth/registry dependencies in this composition. |
| `src/core/contracts.ts` | same commit; blob `a7cfa459f175eb8f101c334c3ec56a5d660e12d9` | `ProtectedOperationCaller.actorId` is documented as caller-supplied and not authenticated by Core. |
| `src/core/protected-operation-executor.ts` | same commit; blob `903d8828dec3fc4d417b1aa8ef99aa0d5c8fcd6c` | Executor reads `caller.actorId`; creates a fresh per-invocation UUID; duplicate suppression is process-local object identity. |
| PR #95 | head `8333f302ecbf5d8542c37d0d6c54924b19e1edaa` | Provider-neutral verified-principal boundary and authoritative registry direction. |
| PR #96 | head `b23adc4242a68efa5bc93ec2065fccd986f24116` | Membership lifecycle, generation/version, and revocation design. |
| PR #97 | head `f2360d4679044d1d17c8ad73d1fb0653a7688c73` | Owner-approved D1–D8 policy baseline. |
| PR #98 | head `08e17e47d038a28a9d4140c7461490acf79f904c` | Normative authorization order and acceptance matrix. |
| PR #100 | head `faffb67eb192e19596a01a419c6e2e372c5c71bc` | Source map for the above Core baseline. |
| PR #101 | head `b8e1312ac417508d32e952f4fa2d562b48e2e755` | Registry persistence proposal and candidate admission/lease protocol. |
| PR #102 | head `d22f0ca5d60486f946371c7a20aef055b0b13edb` | Atomic idempotency + admission + initial audit transaction protocol. |
| PR #103 | head `a104db83c8cdd9931d16f5ec0526d436d9190107` | Shared-connection Unit of Work contract and mandatory pre-implementation audit stop. |

The line-level source evidence and original acceptance matrices remain in the referenced PR documents. This addendum supplements; it does not replace or silently amend them.

## 4. H-01 — Trusted principal and tenant authority boundary

### 4.1 Trust layers must remain distinct

A protected request has these distinct values:

1. **Credential/session evidence:** untrusted input until validated by the selected authentication mechanism.
2. **Verified principal:** a server-derived identity established only after successful credential/session validation. Its durable external identity key is the validated issuer + stable subject pair.
3. **Tenant selector:** caller-requested context only; it is not membership evidence.
4. **Authorized tenant scope:** server-derived result of an online authoritative registry check for the verified principal, tenant lifecycle, membership generation/version, role assignments, and exact operation/resource/action.
5. **Client idempotency token:** opaque retry correlation input; never authentication, authorization, tenant membership, or an internal identifier.
6. **Logical operation ID:** server-generated durable identity for one logical request, resolved only after current authentication and authorization.
7. **Execution ID:** server-generated identity for one actual attempt; it is not a substitute for the stable logical operation ID.

Email, display name, username, phone number, raw `actorId`, raw tenant selector, module context, and arbitrary headers must not be used as a durable principal key or as proof of authority.

### 4.2 Trusted ingress contract

The trusted composition boundary must perform this sequence for every protected attempt:

1. Parse the request under existing input-size and validation limits.
2. Validate the credential/session with a separately selected authentication adapter.
3. Resolve the principal from the validated issuer + subject pair. Do not silently merge identities across issuers or use mutable profile attributes as identity.
4. Treat the requested tenant only as a selector.
5. Read the authoritative tenant/principal/membership/role/permission state online and consistently.
6. Deny unless all required states are active and the exact operation definition, resource, and action are authorized.
7. Only after successful authorization, enter the scoped idempotency/admission resolution path.
8. Construct a server-owned, immutable, opaque authority context for downstream execution.

Only the trusted authentication/authorization composition may issue the authority context. Request payloads, feature modules, public Core callers, and ordinary application code must not be able to construct or replace it.

The concrete representation is deliberately open. A TypeScript interface alone is not a security boundary if arbitrary callers can structurally construct it. The eventual implementation must demonstrate runtime provenance (for example, an unexported construction boundary plus an unforgeable in-process capability check); the specific mechanism requires implementation review.

### 4.3 Downstream capability contract

- Core and memory handlers may receive only the minimum server-derived principal, tenant, operation, and execution context needed for their work.
- No handler or feature module receives a generic PostgreSQL pool/client, SQL execution method, raw credential, raw idempotency token, or authority-construction function.
- A module-supplied `actorId`, tenant ID, or policy context is descriptive input only and can never override the trusted authority context.
- A compatibility path that silently falls back to caller-supplied `actorId` is prohibited.
- The server composition root must be the only place that wires authentication, authoritative registry access, idempotency/admission UoW, audit, and Core execution together.
- Health/liveness routes do not establish an authenticated protected-operation session and must not expose tenant or operation state.

### 4.4 H-01 negative acceptance tests

| ID | Scenario | Required result |
|---|---|---|
| I-01 | Missing, malformed, expired, wrong-audience, wrong-issuer, or unverifiable credential | Deny before registry-authorized operation lookup, idempotency lookup, or memory effect. |
| I-02 | Caller supplies another person's `actorId` | Supplied value cannot change the verified principal or authorization result. |
| I-03 | Caller supplies a tenant ID for which the principal has no membership | Deny; no cross-tenant operation existence/result disclosure. |
| I-04 | Valid principal, suspended/revoked membership | Deny every new attempt and retry before idempotency lookup. |
| I-05 | Same subject under two different issuers | Resolve as distinct external identities unless a separate audited linking policy is later approved. |
| I-06 | Tenant selector is changed while reusing the same client token | Scope mismatch must not resolve another tenant's operation; fail closed without existence disclosure. |
| I-07 | Registry unavailable, timeout, malformed snapshot, or version inconsistency | Deny before any new effect; never fall back to token claims or cached positive authorization. |
| I-08 | Module attempts to construct or mutate trusted authority context | Construction must be unavailable or rejected; immutable authority provenance remains intact. |
| I-09 | Retry after membership revocation | Reauthenticate and reauthorize; deny before idempotency lookup, without deleting or replaying the unresolved record. |
| I-10 | Raw credential, raw token, or protected memory value appears in logs/audit | Test fails; only approved safe identifiers/digests and classifications may be recorded. |

## 5. H-02 — Admission and revocation serialization contract

### 5.1 Required linearization rule

Admission and revocation must have one deterministic database serialization order for a given tenant/principal/membership generation.

- If revocation commits first, a new admission must observe the revoked/suspended state or changed authorization version and must be denied.
- If a valid admission commits first, it is an already admitted attempt and may proceed only under the immutable D6 deadline/budget recorded with that admission.
- A stale positive authorization read is never sufficient to admit an operation.
- Every later request/retry must reauthenticate and reauthorize online before idempotency lookup. An earlier admission or token possession is not a bypass around current authorization.
- No database lock is held while a memory effect or other unbounded application work executes.

The database commit is the proposed linearization point for admission and for revocation. The final implementation must prove that both paths contend on the same authoritative membership/authorization state and cannot commit contradictory orderings.

### 5.2 Atomic first-admission transaction

The first-admission path must use the single transaction Unit of Work described in PR #103, backed by one checked-out PostgreSQL connection. In that transaction, the implementation must:

1. Establish a consistent authorization snapshot and acquire the required membership/permission serialization locks.
2. Validate tenant state, principal state (once lifecycle is selected), membership state/generation/version, and the exact operation/resource/action permission.
3. If authorization fails, stop before idempotency lookup and return a non-disclosing denial.
4. Resolve the idempotency scope using the server-verified principal, tenant, operation definition, and approved request fingerprint.
5. For a new logical request, atomically persist:
   - the scoped idempotency mapping and immutable fingerprint;
   - the bounded authorization admission bound to principal, tenant, membership generation/version, operation definition/action, and server-generated logical operation ID;
   - the initial durable audit operation/decision record with stable event identity.
6. Verify that the mapping, admission, and audit records form one complete, mutually consistent tuple.
7. Commit once and release the connection.
8. Permit the first memory effect only after a confirmed commit.

No memory effect, module callback, network call, or unbounded wait may occur while the transaction is open. The initial mapping/admission/audit facts must not be committed in separate transactions.

For an existing mapping, the implementation must verify the request fingerprint and the complete matching admission/audit tuple. Missing or mismatched records are integrity failures: fail closed, preserve evidence, and require controlled recovery. Do not silently repair the tuple or mint a replacement logical ID.

### 5.3 Shared serialization with revocation

Admission and every permission-changing lifecycle path must use one documented lock-order protocol over the authoritative rows/relations.

At minimum:

- Admission locks/validates the tenant and membership/permission state needed for its decision and retains the relevant conflicting locks until the complete admission tuple commits.
- Revocation/suspension/role-change transactions acquire conflicting locks under the same canonical order, change the relevant state/version, and persist the lifecycle audit event atomically.
- The database must prevent a concurrent role update from producing a mixed permission snapshot.
- Concurrent revoke/reactivate must preserve membership generation history; a revoked generation cannot be silently reactivated as though no revocation occurred.
- Deadlock, serialization failure, lock timeout, statement timeout, pool exhaustion, or registry unavailability fails closed for a new admission. Any bounded transaction retry must restart from a fresh authorization snapshot and must not reuse a stale allow decision.
- The exact row-lock modes, relation order, isolation level, version/CAS strategy, indexes, and retry policy remain open until the concrete schema is reviewed and concurrency-tested.

A transaction isolation label alone is not evidence. The implementation must provide a source-backed proof and adversarial PostgreSQL tests for the actual chosen lock/version strategy.

### 5.4 D6 in-flight boundary that remains unresolved

The owner-approved D6 policy permits an attempt admitted before revocation to finish only within a strictly enforced operation deadline and bounded execution budget. It does not, by itself, fully specify whether an admission committed before revocation but whose memory effect has not yet started may begin that effect after revocation.

This distinction must be resolved explicitly before implementation:

- **Already-running effect:** must not exceed the immutable deadline/budget; cancellation/timeout is not proof that the underlying handler stopped.
- **Admitted but effect not yet started:** whether the admission lease permits the effect to start after a later revocation is still an open semantic decision.
- **New request or retry after revocation:** always denied before idempotency lookup under D8, even if an earlier operation record exists.
- **Internal continuation of an already-running attempt:** may use only the original immutable admission; it cannot mint a new logical operation, renew the lease, or restart an effect after its budget/deadline is exhausted.
- **Recovery:** platform-owner-only, evidence-based, audited, and never blind replay.

Until the admitted-but-not-started case, numeric deadline, execution budget, and effect-boundary enforcement are resolved and tested, the project must not claim D6 conformance.

### 5.5 Unknown commit and failure semantics

| Failure point | Required handling |
|---|---|
| Before transaction commit; rollback is confirmed | No admission/effect. Any retry must reauthenticate and reauthorize from a fresh snapshot. |
| Commit confirmed | Complete mapping/admission/audit tuple exists; only then may the first effect start. |
| Connection/acknowledgement lost during COMMIT | Treat commit status as unknown, not rolled back. Do not start an effect. Resolve the same scoped operation on a fresh authoritative connection after current authorization. |
| Mapping exists but admission/audit is absent or mismatched | Integrity failure; fail closed, preserve evidence, no automatic repair or new logical ID. |
| Revocation commits before admission | Deny; no mapping/admission/effect is created by that attempt. |
| Admission commits before revocation | Preserve the immutable admission; enforce only the explicitly approved D6 continuation semantics and bound. |
| Registry or database unavailable | Fail closed before new effect; do not infer absence or use cached positive authority. |
| Caller timeout or disconnect | Does not prove cancellation or rollback; classify outcome conservatively and resolve the same logical operation. |

## 6. H-02 concurrency acceptance matrix

These tests must run against disposable local PostgreSQL with synthetic data, using the exact candidate schema, roles, and transaction implementation. Unit tests or in-memory mocks are not substitutes for the database race tests.

| ID | Controlled interleaving | Required result |
|---|---|---|
| A-01 | Revocation commits before admission acquires/validates the membership state | Admission denied; no mapping, admission, initial audit tuple, or effect. |
| A-02 | Admission obtains serialization lock first and commits the complete tuple before revocation | Exactly one admission; revocation follows; continuation follows only the approved D6 rule and immutable bound. |
| A-03 | Revocation waits while admission transaction is open | No contradictory outcome; the committed order determines the result. |
| A-04 | Admission waits while revocation commits | Admission re-reads current state/version and denies; no stale allow. |
| A-05 | Two concurrent first requests use the same scoped token and identical fingerprint | Exactly one logical operation/admission tuple; the other resolves the same record after current authorization. |
| A-06 | Two concurrent requests use the same scoped token but different fingerprints | One immutable mapping wins; the conflicting request fails without a second logical ID or effect. |
| A-07 | Membership role changes concurrently with admission | Authorization observes one consistent permission version; no mixed or stale-positive grant. |
| A-08 | Two concurrent revoke/reactivate lifecycle attempts | Deterministic serialized transitions; generation history and audit evidence preserved. |
| A-09 | Commit succeeds but acknowledgement is dropped | No duplicate logical ID or effect; same token resolves the persisted tuple after reauthentication/reauthorization. |
| A-10 | Crash/connection loss between mapping, admission, and audit writes before commit | Transaction rolls back as one unit; no partial tuple is visible. |
| A-11 | Integrity tuple deliberately corrupted or incomplete in a test fixture | Fail closed; preserve evidence; no silent repair/replay. |
| A-12 | Registry lock timeout, deadlock, serialization failure, or pool exhaustion | Fail closed; bounded retries use fresh authorization; no effect on stale authority. |
| A-13 | Caller disconnects or deadline expires while handler is unresolved | No assumption of cancellation; preserve unknown outcome and prohibit blind replay. |
| A-14 | Retry arrives after revocation with a previously valid token | Current authorization denies before idempotency lookup; no operation-existence disclosure. |
| A-15 | Admitted operation reaches its deadline/budget boundary | No new effect start or continuation beyond the approved enforceable bound; outcome remains conservative if settlement is unknown. |

Test orchestration must use explicit barriers/markers rather than timing sleeps as the only evidence of ordering. Each race test must assert durable database state, returned classification, and whether an effect counter/fixture changed. Test output must not include raw credentials, tokens, or memory payloads.

## 7. Required evidence to close H-01 and H-02

H-01 can be considered resolved only when all of the following are available on an exact implementation head:

- A selected authentication mechanism and documented validation configuration, approved separately by the owner.
- A trusted composition-root path that creates verified principal and authorized tenant scope; no caller/module can forge or override it.
- A source trace showing the request cannot reach protected operation execution or idempotency resolution without successful authentication and online authorization.
- H-01 negative tests I-01 through I-10, with synthetic-only fixtures and safe-output checks.
- Exact-head CI and an independent technical/security review of the implementation.

H-02 can be considered resolved only when all of the following are available on an exact implementation head:

- Concrete PostgreSQL schema/constraints and least-privilege grants, reviewed under the separate DDL/migration gate.
- One transaction-aware UoW implementation using the same checked-out connection for authorization admission, idempotency mapping, and initial durable audit.
- A documented lock order/isolation/version protocol shared by admission and revocation.
- Explicit owner-approved interpretation of the D6 admitted-but-not-started case and approved numeric deadline/budget.
- Enforced effect-boundary deadline/budget; cooperative abort alone is insufficient evidence.
- PostgreSQL concurrency/failure tests A-01 through A-15, including lost commit acknowledgement, revocation races, duplicate requests, and restart/unknown-outcome paths.
- Exact-head CI, source review, and independent technical/security review.

A successful CI run for the existing audit adapter or a process-kill test after a confirmed commit does not, by itself, close these end-to-end admission/revocation findings.

## 8. Open decisions — no defaults invented here

The following remain open and must not be silently selected by implementation:

1. Concrete authentication provider/standard, trusted issuer configuration, key/session validation and rotation, and local development test identity mechanism.
2. Principal provisioning, disablement, linking, and recovery lifecycle.
3. Exact tenant/principal/membership/role relation schema and database constraints.
4. Exact role-to-Core-operation/resource/action mapping.
5. PostgreSQL isolation level, row-lock modes, canonical lock order, version/CAS strategy, and bounded serialization retry policy.
6. Whether a previously committed admission whose effect has not started may start after revocation.
7. Numeric D6 operation deadline and execution budget, derived with D7 resource/concurrency policy.
8. Exact handling of role/permission changes for an already admitted attempt, including whether the admission captures a complete immutable permission snapshot or a version reference.
9. Database pool, lock, statement, and transaction ceilings, and operational handling of saturation.
10. Audit schema, retention, backup/restore, and key custody as governed by their separate owner decisions.

## 8.1 Owner-approved policy versus still-open implementation choices

For avoidance of doubt, **D1–D8 were already explicitly approved by the Founder in PR #97** and remain the binding v1 policy baseline. This addendum does not reopen or amend those decisions.

The following are implementation/design details or a narrowly unresolved interpretation, not a statement that all owner policy decisions remain open:

- D6 interpretation for an admission committed before revocation whose effect has not yet started (see PR #107; Founder decision required before implementation).
- Numeric D6 deadline and execution-budget values, coordinated with D7.
- D7 resource, concurrency, queue, database pool, statement, lock, transaction, and retry bounds.
- Authentication provider/issuer configuration and principal lifecycle.
- Concrete registry schema, role/permission mapping, PostgreSQL lock/isolation/CAS protocol, and runtime authority representation.
- Exact effect-boundary fencing and crash/recovery behavior.

All other approved D1–D8 policy constraints remain binding. No implementation may silently reinterpret them.

## 9. Gated next sequence

1. Record this addendum as a documentation proposal and obtain source-level review.
2. Have Hanieh re-evaluate H-01/H-02 against this addendum and the exact source snapshots; she must distinguish clarified design from implemented evidence.
3. Resolve the open owner decisions above that are prerequisites to concrete schema/locking and effect-boundary design.
4. Preserve the mandatory independent security/architecture audit checkpoint recorded in PR #103. No DDL, migration, schema change, or runtime implementation may begin until the independent audit report is recorded and the owner gives a separate, explicit go-ahead for a named implementation slice.
5. After that gate, prepare a separate, narrowly scoped implementation proposal with exact files, tests, and rollback/failure behavior. This document does not authorize that work.

## 10. Scope and non-authorization

- Documentation only: this addendum proposes contracts and tests; it changes no application code, SQL, schema, migration, workflow, dependency, configuration, or credential.
- No authentication provider is selected.
- No numeric D6/D7 value is chosen.
- No D6/D7 conformance or production-readiness claim is made.
- No test/CI result is claimed by this document.
- No merge, release, deployment, or production use is authorized.
- `main` remains untouched.
