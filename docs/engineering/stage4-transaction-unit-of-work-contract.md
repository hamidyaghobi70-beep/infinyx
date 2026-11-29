# Stage 4 Transaction Unit of Work — Contract and Failure Semantics

**Status:** Proposed contract; design-only; not approved for runtime implementation.  
**Parent:** PR #102, Admission/Idempotency/Audit Atomicity Protocol.  
**Purpose:** Define the smallest trusted API boundary capable of implementing the atomic protocol without leaking a general PostgreSQL client to Core modules.

## 1. Contract decision

Use one composition-root-owned transaction unit of work (UoW) backed by one checked-out PostgreSQL connection. The UoW coordinates only these repositories:

- tenant membership and permission admission;
- scoped idempotency mapping and immutable request fingerprint;
- initial durable audit decision/operation record.

The first-admission path must commit all three durable facts together. No memory effect is callable from inside the transaction callback. The caller may start the effect only after the UoW reports a confirmed commit.

The public Core/module layer must not receive a generic pool, client, query method, SQL text, or arbitrary transaction callback. The UoW is an infrastructure capability held by the trusted server composition root.

## 2. Conceptual TypeScript surface

The following is a contract sketch, not source code approved for implementation:

```ts
type LogicalOperationId = string & { readonly __brand: "LogicalOperationId" };
type ExecutionId = string & { readonly __brand: "ExecutionId" };
type AdmissionId = string & { readonly __brand: "AdmissionId" };

interface VerifiedRequestAuthority {
  readonly principalId: string;
  readonly tenantId: string;
  readonly operationDefinitionId: string;
  readonly action: "read" | "write" | "delete";
  // Created only by trusted authentication + online authorization.
}

interface AdmissionRequest {
  readonly authority: VerifiedRequestAuthority;
  readonly tokenDigest: Uint8Array;
  readonly requestFingerprint: Uint8Array;
  readonly requestedAt: string;
  readonly policyVersion: string;
}

type AdmissionResolution =
  | { readonly status: "created"; readonly logicalOperationId: LogicalOperationId;
      readonly admissionId: AdmissionId; readonly deadline: string; readonly budget: number }
  | { readonly status: "existing"; readonly logicalOperationId: LogicalOperationId;
      readonly admissionId: AdmissionId; readonly lifecycle: "pending" | "terminal" }
  | { readonly status: "fingerprint_conflict" }
  | { readonly status: "integrity_failure" };

interface Stage4AdmissionUnitOfWork {
  admitAndRecord(request: AdmissionRequest): Promise<AdmissionResolution>;
  resolveForAuthorizedRetry(request: AdmissionRequest): Promise<AdmissionResolution>;
}
```

Important constraints:

- The actual API should not accept a caller-constructed `VerifiedRequestAuthority`; trusted ingress/authz composition should construct an opaque, non-exported capability.
- Do not expose `tokenDigest` or `requestFingerprint` outside the security/infrastructure boundary if they can be computed there from validated request data.
- Do not allow a caller to supply `logicalOperationId`, `admissionId`, deadline, budget, membership version, or audit event identity on first admission.
- IDs are server-generated. The operation definition and fingerprint use a server-owned canonical mapping.
- The API must preserve the existing Promise-based Core contract and typed `MEMORY_OUTCOME_UNKNOWN` behavior; this document does not redesign the public memory API.

## 3. Internal transaction lifecycle

The implementation-owned transaction runner should:

1. Acquire one client from the single authoritative PostgreSQL pool.
2. Begin a transaction with the explicitly selected isolation/locking policy.
3. Lock and validate tenant, principal, membership generation/version, and permission rows using the approved lock order.
4. Resolve or insert the scoped idempotency mapping under a unique constraint.
5. For a new mapping, insert admission and initial audit operation/decision through transaction-aware repository methods using the exact same client.
6. Validate that the complete mapping/admission/audit tuple is mutually consistent.
7. Commit once.
8. Release the client.
9. Only after a confirmed commit, return `created` and permit the caller to begin the first memory effect.

The UoW must not call `GuardedMemoryPort`, `MemoryPort`, external tools, callbacks supplied by modules, or any effectful application service while the transaction is open. No network request or unbounded wait is allowed inside the transaction.

For an existing idempotency mapping, verify the matching fingerprint and complete durable tuple. Do not insert a replacement admission or audit decision to conceal missing/corrupt state.

## 4. Audit adapter integration boundary

Current source evidence (PR #84 branch `feat/stage4-postgres-audit-reconciliation`):

- `src/security/postgres-memory-audit-adapter.ts`, blob `5671000290e79a181349c3007876b79e00122016`.
- `recordDecision()` checks out its own client, issues `BEGIN`, invokes `infinyx_audit_record_decision`, commits, and releases.
- The adapter's pool is private and the method has no transaction/client parameter.
- The migration SQL defines `infinyx_audit_record_decision` as a PL/pgSQL function with no transaction control. PostgreSQL can execute it inside an outer caller-owned transaction.
- Runtime table writes are revoked; the dedicated audit role receives narrowly scoped function EXECUTE grants and SELECT privileges.

Therefore the preferred future change is not to pass a generic client into Core. Create an internal transaction-aware audit repository method that accepts a private infrastructure transaction capability and invokes the existing validated SQL function on that transaction's client. The standalone adapter API may remain for non-atomic append/reconciliation use, but it must not be used for the initial atomic admission tuple.

The same transaction client must be used by registry and idempotency repositories. Pool identity alone is not sufficient; separate clients from the same pool are separate transactions.

## 5. Commit and failure classification

The UoW must distinguish:

- **Pre-commit failure with confirmed rollback:** no tuple committed; a bounded retry may be considered only after fresh authorization and policy checks.
- **Confirmed commit:** complete tuple is durable according to the configured PostgreSQL commit contract; only now may the first effect begin.
- **Commit acknowledgement unknown:** connection loss, timeout, or transport error during/after COMMIT where commit status cannot be proven. Return a typed unknown result with the stable logical operation ID only if it was already safely known; otherwise require resolution using the same scoped token. Never claim rollback and never start the effect.
- **Integrity failure:** mapping/admission/audit rows disagree, are incomplete, or violate immutable bindings. Fail closed, preserve evidence, and require owner recovery; do not auto-heal by minting new IDs.
- **Authorization failure:** deny before idempotency lookup as required by D8. Do not reveal whether a mapping exists.

A failed COMMIT response is not proof that PostgreSQL rolled back. Attempting ROLLBACK on a broken connection cannot convert an uncertain commit into a known rollback. Resolution must use a fresh connection to the authoritative primary/read-after-write-consistent database, scoped by the already authenticated and currently authorized request.

The typed `MEMORY_OUTCOME_UNKNOWN` contract must remain conservative: no blind replay; distinguish whether the memory effect has started, may have happened, or is known not to have happened.

## 6. Authorization and revocation serialization

D8 requires every request attempt, including retries, to authenticate and check current online membership/permission before idempotency lookup. The transaction must then serialize admission against revocation:

- Define one lock order used by both admission and membership/role mutation paths.
- Admission must hold the required membership/permission locks until the mapping/admission/audit tuple commits.
- Revocation must acquire conflicting locks and update membership generation/state plus its durable lifecycle audit in its own atomic transaction.
- If revocation commits first, admission must observe revoked state and fail.
- If admission commits first, it may continue only within its immutable, already persisted D6 deadline/budget.
- Do not hold database locks for the duration of the memory effect. Admission is a durable lease/fact; runtime enforces its bounded validity separately.
- A retry after revocation is denied before looking up the token. A platform-owner recovery workflow is separate and audited.

The exact row locks, role-grant consistency strategy, isolation level, and serialization retry behavior remain unresolved until a concrete schema and concurrency proof are reviewed.

## 7. Audit event and identity semantics

- The initial decision row and its `DECISION_RECORDED` event are created in the same transaction as idempotency and admission.
- The initial event ID must be stable for that logical operation. Generate it once within the transaction attempt and persist it; uncertain commit resolution reads the persisted event rather than inventing another event.
- Later outcome events use their own stable event IDs and existing append-only transition rules.
- Repeated append with the same event ID and identical immutable content is idempotent; same event ID with different content is an integrity conflict.
- The initial audit row must bind verified principal/tenant, operation definition/action/resource, request fingerprint or approved digest, admission/membership version, and policy decision without storing raw client tokens or sensitive memory payload.
- Exact audit schema and privacy/retention fields remain a separate design gate.

## 8. Pool, transaction, and query bounds

The UoW must use the single approved local PostgreSQL authority and a bounded pool. Before implementation, D7 must define:

- maximum pool connections and reserved capacity for recovery/admin paths;
- connection acquisition timeout;
- statement and lock timeouts;
- transaction duration ceiling;
- bounded serialization/deadlock retry count and total retry time;
- maximum in-flight admissions and operation budgets;
- behavior on pool exhaustion or configuration mismatch (fail closed).

No numeric values are selected here. The transaction callback must contain only bounded database work. It must not wait for queue capacity, call network services, or run user/module code while holding a connection.

## 9. Required acceptance tests

### Atomic tuple
1. Successful first admission creates exactly one mapping, one admission, one audit operation, and one initial audit event.
2. Inject failure after each individual insert/function call; rollback leaves none of the tuple.
3. Commit acknowledgement is dropped after server commit; fresh authoritative resolution finds the complete tuple and no second logical ID is created.
4. Connection drops before commit and database confirms rollback; no partial tuple exists.
5. Mapping exists but admission is absent; resolver returns integrity failure and does not create a replacement.
6. Admission exists but initial audit fact is absent; resolver returns integrity failure.
7. Audit immutable fields disagree with mapping/admission; fail closed.
8. Concurrent same-token/same-fingerprint admissions converge to one logical ID and one complete tuple.
9. Same scoped token with changed fingerprint returns conflict.
10. Different principal/tenant/operation scopes do not collide.

### Authorization and concurrency
11. Revocation commits before admission; admission is denied.
12. Admission commits before revocation; persisted lease is bounded and no DB lock is retained during effect.
13. Retry after revocation is denied before idempotency lookup.
14. Concurrent role changes cannot create a mixed authorization snapshot.
15. Lock timeout, deadlock, or serialization retry exhaustion fails closed.
16. Stable lock order prevents a reproducible admission/revocation deadlock cycle.

### Runtime boundary and failure semantics
17. No memory effect starts before confirmed UoW commit.
18. Unknown COMMIT acknowledgement never triggers an effect or blind retry.
19. UoW never invokes module callbacks or arbitrary code inside a transaction.
20. Ordinary runtime cannot issue direct table writes or obtain the transaction client.
21. All fixtures are synthetic; raw tokens, fingerprints, and payloads are absent from logs/errors.

Tests must include real PostgreSQL integration tests, deterministic fault injection around commit, process restart, and concurrency barriers. Unit mocks alone are insufficient evidence.

## 10. Open gates before DDL or implementation

1. Owner selection of authentication provider and principal normalization.
2. Exact operation/resource registry and authorization mapping.
3. Idempotency canonicalization, digest/key custody, rotation, token syntax and expiry.
4. Final relation schema, constraints, unique indexes and lifecycle retention.
5. Isolation/locking proof for admission versus revocation/role changes.
6. D6/D7 numeric deadlines, budgets, pool limits, timeouts and retries.
7. Audit schema field/privacy/retention alignment.
8. Local PostgreSQL grants, role provisioning, backup and restore validation.
9. Independent security/architecture audit of the consolidated design and acceptance matrix.

## 11. Explicit audit checkpoint

**Independent audit is required before any DDL/migration implementation or runtime implementation begins.** The audit must inspect the consolidated PR #96–#103 design chain, exact source/migration evidence, transaction/locking semantics, idempotency and audit invariants, D6/D7 enforcement feasibility, failure/recovery behavior, and least-privilege grants.

When this checkpoint is reached, stop and report it explicitly to the owner. Do not continue into schema implementation, code changes, or a later slice until independent audit findings are recorded and the owner gives a separate go-ahead.

This document itself is not an independent audit and does not claim approval.

## 12. Scope boundary

- Documentation only; no runtime code, SQL, migrations, dependencies, configuration, or credentials changed.
- No production or real-user data; synthetic test data only.
- No D6/D7 numeric conformance claim.
- No merge, release, deployment, or schema implementation authorization.
