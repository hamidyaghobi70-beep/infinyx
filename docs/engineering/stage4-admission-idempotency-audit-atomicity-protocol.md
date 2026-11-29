# Stage 4 Admission, Idempotency, and Audit Atomicity — Protocol Addendum

**Status:** Proposed design refinement; not approved for schema or runtime implementation.  
**Parent design:** PR #101, Tenant Registry PostgreSQL Persistence Design.  
**Scope:** Resolve the transaction-ordering question shared by D6 admission, trusted idempotency, and durable audit. Documentation only.

## 1. Executive conclusion

The three durable facts that must agree for a protected operation are:

1. the verified request's idempotency mapping to one stable logical operation ID;
2. the authorization admission under one active tenant-membership generation/version, with immutable deadline and bounded execution budget;
3. the initial durable audit operation/decision record for that same logical operation.

These facts must be committed in **one PostgreSQL transaction on one database transaction connection** before the memory effect may begin. A sequence of independent commits is not equivalent: it can leave an admitted operation without its idempotency mapping or audit evidence, or an idempotency mapping without a valid admission.

This is a protocol recommendation, not proof that the current adapter supports it. The existing `PostgresMemoryAuditAdapter` owns its pool and opens/commits a separate transaction in `recordDecision`; its public API does not accept a caller-owned transaction/client. It therefore cannot currently participate in an atomic registry + idempotency + audit transaction without a deliberately designed shared unit-of-work boundary.

## 2. Required identifiers and immutable bindings

Keep these identities distinct:

- **Client idempotency token:** opaque retry-correlation input. It is not authentication, a principal ID, tenant authority, or an internal operation ID. Never persist or log its raw value.
- **Idempotency token digest:** server-derived lookup key, scoped by the verified principal, selected-and-authorized tenant, and stable operation definition. Digest algorithm, canonicalization, key custody, and rotation remain open.
- **Logical operation ID:** server-generated UUID, created once for the logical request and durably mapped from the scoped token digest. All retries of the same logical request resolve to this same ID.
- **Execution ID:** fresh server-generated UUID for each individual attempt. It is not used as the durable idempotency key.
- **Admission ID:** may be the logical operation ID if one admission per logical operation is guaranteed; otherwise use a distinct stable ID with a uniqueness constraint. Do not create a new admission merely because an acknowledgement was lost.

The immutable request fingerprint must bind the operation definition and all security-relevant inputs that determine its effect. Reuse of a scoped token with a different fingerprint is a conflict, not a retry.

## 3. Admission transaction protocol

The recommended first-admission protocol is a single short transaction:

1. Authenticate the current attempt and derive the stable principal from the validated issuer/subject.
2. Resolve the tenant selector to an immutable tenant ID, then perform the authoritative online membership/permission check. This check occurs before idempotency lookup, preserving D8: a revoked caller cannot use a retry to learn or resume protected operation state.
3. Begin one database transaction on the authoritative PostgreSQL database.
4. Lock/read the relevant tenant, principal, membership generation/version, and permission state using a concurrency strategy proven against concurrent revocation and role changes. A positive decision must come from one consistent snapshot.
5. Resolve the scoped token digest and fingerprint:
   - if an existing mapping has the same fingerprint, return its existing logical operation ID and follow the retry-resolution rules in section 5;
   - if the token exists with a different fingerprint, reject with a safe conflict;
   - otherwise generate one logical operation ID and insert the mapping under a database uniqueness constraint.
6. In that same transaction, create the admission bound to logical operation ID, tenant ID, principal ID, membership generation/version, exact operation/resource definition, server-derived absolute deadline, and bounded execution budget.
7. In that same transaction, insert the initial durable audit operation/decision fact using the same logical operation ID and immutable security-relevant request fields.
8. Commit. Only after successful commit acknowledgement may the first memory effect be invoked.

The exact SQL, row-lock mode, isolation level, unique indexes, and security-definer function boundaries are implementation design work. The transaction must handle uniqueness races by resolving the winner's existing row, never by minting a second logical ID. On an existing mapping, the resolver must verify that the matching admission and initial audit operation are also present and bound to the same immutable tuple. A missing or mismatched member of the tuple is an integrity failure: fail closed, do not start an effect, and preserve the evidence for owner recovery. Never silently repair a partial tuple by creating a fresh ID or admission.

## 4. Revocation ordering and in-flight execution

The protocol must preserve both D8 and D6:

- Every new request/retry reauthenticates and checks current online membership and operation permission before idempotency lookup. A revoked or suspended membership is denied before any effect and before exposing operation status.
- Revocation updates the membership state/version transactionally. It prevents any admission whose authorization decision is ordered after the revocation commit.
- An admission committed before revocation may continue only under the exact immutable deadline and remaining execution budget recorded at admission.
- No admission renewal or budget replenishment is allowed after revocation.
- Runtime effect boundaries must verify that the same admission remains valid and that the underlying work has not already been attempted in a way that could duplicate a side effect.
- If the runtime cannot enforce the numeric deadline and budget at every relevant effect boundary, it must not claim D6 conformance.

The authorization transaction and revocation transaction need a proven serialization/locking rule. Merely reading an active membership row and later inserting an admission is insufficient if revocation can commit in between.

## 5. Retry and uncertain-acknowledgement semantics

A retry is a new authenticated attempt, not permission to replay.

- Reauthenticate and reauthorize online first, on every retry.
- If authorization succeeds, resolve the same scoped token digest and fingerprint to the same logical operation ID.
- If the admission transaction's commit acknowledgement was lost, query the authoritative database for that same mapping/admission/audit tuple. Do not create a new logical ID and do not start the effect while the tuple's existence is unknown.
- If the complete tuple is found, return a status that reflects the persisted lifecycle. Do not infer that the effect ran merely because admission and decision were committed.
- If the authoritative database confirms no tuple exists, a new admission transaction may be attempted only while the authenticated attempt is still authorized and within its own bounded request policy.
- If the database is unavailable or the tuple is only partially visible due to an inconsistent read endpoint, outcome remains unknown; fail closed.
- A terminal effect outcome must never trigger automatic re-execution. A terminal audit append with uncertain acknowledgement is resolved by its stable event identity, not by rerunning the memory effect.
- A caller timeout does not cancel underlying work and does not release resource reservations until actual settlement.

After revocation, D8 takes precedence for later caller attempts: they are denied before idempotency lookup. Platform-owner recovery remains a separate, audited, evidence-based path; it is not a bypass for the caller authorization check.

## 6. Why separate commits are rejected

The following ordering is unsafe as a general protocol:

- commit idempotency mapping;
- commit registry admission;
- commit audit decision;
- begin effect.

A crash or database failure between any two commits creates durable partial state. Reversing the order merely changes which partial state is possible. Compensating deletes are not an acceptable repair because they can erase evidence and race with a concurrent retry.

Likewise, calling the current audit adapter's `recordDecision` from inside a registry transaction does not make the operations atomic: the adapter obtains its own connection and commits independently.

## 7. Required persistence and API shape (conceptual)

A future implementation should expose one narrowly scoped transaction capability owned by the composition root, not raw SQL or a general-purpose database client to modules. Conceptually it needs to:

- atomically claim/resolve the scoped idempotency mapping;
- validate and record the authorization admission;
- create the initial durable audit fact;
- return a commit acknowledgement or an explicitly unknown result;
- support authoritative read-only resolution by the same logical operation ID;
- append later audit outcome events using stable event IDs and valid lifecycle transitions.

The unit-of-work boundary must use one PostgreSQL transaction/client and one authoritative database. No distributed transaction or cross-database atomicity is assumed. Runtime roles must receive only the narrowly required function/statement privileges. Migration/admin authority remains separate.

Do not weaken the existing append-only audit model to achieve this. Prefer a transaction-aware repository API that accepts only the composition-root-owned transaction capability and invokes the existing narrowly granted SQL function on that same client. If the API cannot safely expose that capability, design a new narrowly scoped transaction function/repository and test it; do not call independently committing adapter methods and describe the result as atomic.

## 8. D7 dependency and numeric bounds

D7 deliberately selects no numeric quotas, deadlines, queue limits, retry counts, or concurrency budgets. Therefore this addendum does **not** select D6 values.

Before D6 implementation, the owner-approved resource policy must provide, at minimum:

- maximum end-to-end operation deadline and its start point;
- maximum execution budget and the unit/measurement method;
- whether queue wait consumes the deadline (recommended: yes, if any bounded queue is later approved);
- database statement/lock timeouts and bounded retry budget;
- maximum in-flight admissions globally and by operation class;
- payload/decoded-value bounds relevant to the protected operation;
- behavior when enforcement state is unavailable or inconsistent (fail closed).

The enforcement design must prove that these bounds are checked before each effect boundary and that a timeout cannot be mistaken for cancellation or settlement.

## 9. Acceptance tests required before schema freeze

1. Concurrent identical first requests produce exactly one logical operation ID, one admission, and one initial audit operation.
2. Same scoped token with a different canonical fingerprint is rejected without creating another admission.
3. Different verified principal, tenant, or operation scope does not collide with another token mapping.
4. Commit succeeds but acknowledgement is lost: lookup resolves the complete tuple by the same logical operation ID; no second ID is minted.
5. Commit rolls back: no partial idempotency/admission/audit tuple is visible.
6. Failure at each statement before commit rolls back all three durable facts.
7. Revocation committed first prevents admission.
8. Admission committed first may continue only within the enforced immutable deadline/budget.
9. Retry after revocation is denied before idempotency lookup and before effect.
10. Membership role/version changes cannot produce an admission from a mixed authorization snapshot.
11. Audit uniqueness/append-only constraints remain effective under concurrent retries.
12. Terminal effect outcomes and uncertain terminal-audit acknowledgements never cause automatic effect replay.
13. Database outage, lock timeout, serialization failure, or uncertain commit fails closed and preserves unknown-outcome semantics.
14. Process restart resolves mapping, admission, and audit from durable state without process-local identity assumptions.
15. All tests use synthetic identities, tokens, tenants, and operation values; no raw token or payload is emitted in logs.

## 10. Open owner decisions and gates

This protocol does not silently decide:

- idempotency digest algorithm, canonicalization format, digest-key custody/rotation;
- exact schema, SQL functions, transaction isolation, row-lock strategy, and conflict SQL;
- numeric D6/D7 deadlines, budgets, quotas, concurrency and timeout values;
- whether a logical operation can have more than one admission (the default recommendation is one);
- exact audit event fields and retention alignment;
- runtime API and recovery-worker integration;
- local PostgreSQL configuration and restore-tested durability.

These must be resolved before DDL/schema freeze and separately approved before implementation. The current adapter remains independently committing and is not transaction-aware.

## 11. Scope boundary

- Design-only addendum; no runtime code, SQL, migration, configuration, dependency, or credential changes.
- No production credentials, production/customer data, hosted service, or network exposure.
- No D6 numeric conformance claim.
- No merge, release, or deployment authorization.
