# Stage 4 Tenant Authority — Acceptance Matrix and Bounded Implementation Plan

Status: **Proposed engineering plan based on owner-approved D1–D8 policy; not implementation authorization.**

## 1. Binding policy baseline

- D1: one designated platform owner controls tenant lifecycle.
- D2: owner-managed membership; no public invitations or tenant-admin self-service in v1.
- D3: fixed platform-defined tenant roles; no custom roles.
- D4: memory read, write, and delete permissions are independent; audit and recovery are separate capabilities.
- D5: initial single-owner administration requires reason capture and durable audit; it is not equivalent to dual control.
- D6: revocation denies later attempts; an attempt authorized before revocation may finish only within a strict, enforced operation deadline and bounded execution budget.
- D7: recovery is initially platform-owner-only, evidence-based, audited, and never blind replay.
- D8: online authoritative membership/permission checks for every protected request; no positive authorization cache or offline grace; fail closed on registry unavailability.

## 2. Normative authorization sequence

1. Validate authentication and derive a stable verified principal; never trust caller-supplied actor identifiers.
2. Resolve tenant selector; selection is not authority.
3. Read tenant, principal, membership, role assignments, and permissions from one consistent snapshot or version-checked equivalent.
4. Deny unless tenant/principal/membership are active and the exact operation/resource scope is authorized.
5. Only after authorization, resolve the scoped idempotency record. Never disclose operation existence/results to unauthorized callers.
6. Preserve logical operation ID across retries; keep per-attempt execution ID distinct.
7. Enforce a bounded deadline and execution budget before any effect.
8. Audit administrative transitions without raw credentials, bearer tokens, invitation tokens, idempotency tokens, or memory payloads.

Registry failure, timeout, inconsistent snapshot, or version conflict fails closed before a new memory effect. Never interpret lookup failure as absent membership or use a fallback authorization path.

## 3. Acceptance matrix

### A. Identity and tenant isolation
- A1 unverified/malformed credential denied.
- A2 caller-supplied actor ID cannot override verified principal.
- A3 tenant selector alone grants no authority.
- A4 active principal without membership denied.
- A5 membership in tenant A grants no access to tenant B.
- A6 suspended/closed tenant denies protected operations.
- A7 suspended/revoked principal or membership denies new attempts.
- A8 authorization precedes idempotency lookup and result disclosure.
- A9 cross-tenant operation IDs cannot probe operation existence.

### B. Roles and permissions
- B1 fixed platform-defined role catalog is versioned.
- B2 reader can read, not write/delete.
- B3 contributor can read/write, not delete.
- B4 maintainer can read/write/delete only in its tenant scope.
- B5 write does not imply delete.
- B6 ordinary roles do not imply audit review.
- B7 membership administration does not imply recovery capability.
- B8 unknown role/permission fails closed.
- B9 exact Core operation mapping; no generic admin bypass.

### C. Administrative lifecycle
- C1 tenant creation does not implicitly activate it.
- C2 only platform owner can create/activate/suspend/close tenants.
- C3 only platform owner provisions/suspends/revokes/reinstates membership in v1.
- C4 members cannot elevate or grant themselves membership.
- C5 transitions record actor, timestamp, safe reason code, correlation ID.
- C6 raw credentials/idempotency values absent from audit.
- C7 closure/revocation preserve history and unresolved operation/audit evidence.
- C8 no public invitation or join routes in v1.

### D. Consistency, concurrency, revocation
- D1 authorization facts come from a consistent snapshot/version check.
- D2 concurrent revocation cannot yield a partially updated authorization state.
- D3 revocation committed before authorization linearization denies the attempt.
- D4 authorization linearized before revocation may finish only within enforced deadline/budget.
- D5 every retry reauthenticates/reauthorizes; revoked membership blocks it.
- D6 version conflict causes bounded reread or fail-closed denial, never stale-positive fallback.
- D7 caller timeout does not prove underlying work cancelled/settled.
- D8 revocation never creates a replacement logical ID or replays unresolved writes/deletes.

### E. Availability and readiness
- E1 registry unavailable, timeout, malformed response, or inconsistent version fails closed.
- E2 no positive authorization cache or offline grace.
- E3 liveness is distinct from authorization readiness.
- E4 registry recovery never automatically replays denied/unresolved effects.
- E5 lookup timeout/deadline values come from approved resource policy and measured local behavior, not arbitrary guesses.

### F. Audit and recovery
- F1 owner lifecycle changes durably audit actor provenance and safe reason.
- F2 recovery inspection/classification separately authorized and audited.
- F3 unknown evidence remains unknown; timeout is not proof of absence.
- F4 no blind write/delete replay through ordinary recovery.
- F5 unauthorized callers receive no operation-existence/result details.
- F6 audit/recovery do not expose credentials, tokens, or memory payloads.

## 4. Required test classes

Applicable implementation slices must include positive/negative authorization, cross-tenant isolation, role matrix, lifecycle transitions, concurrent grant/revoke, registry timeout/unavailability/version conflict, idempotency ordering and non-disclosure, restart/lost-ack where durable state is introduced, and synthetic-only/safe-output review. All fixtures must be synthetic and non-sensitive.

## 5. Bounded implementation sequence — proposals only

### Slice 0 — Contract and mapping (no runtime changes)
Inventory actual Core protected operations and map each to read/write/delete or separately approved capability; verify trusted principal boundary; specify state transitions and snapshot/version semantics. Deliver contract map and test inventory.

### Slice 1 — Registry persistence design
Propose normalized PostgreSQL entities/constraints for tenant, principal reference, membership, fixed role catalog, assignments, and lifecycle audit. Define uniqueness, foreign keys, state constraints, tenant scoping, migration ownership, and least privilege. No SQL/migration before separate approval.

### Slice 2 — Authorization evaluator
Implement a pure deterministic evaluator over validated snapshots; unknown/inconsistent input fails closed. Add role matrix and cross-tenant tests. No request middleware or DB writes in this slice.

### Slice 3 — Registry repository and consistency
Add bounded read-only repository access with explicit snapshot/version semantics. Test outage, timeout, stale version, and concurrent revocation. No positive cache; runtime identity least-privileged.

### Slice 4 — Owner administration and durable audit
Only after lifecycle/audit contracts approved, add owner-managed transitions with safe reason and durable audit. No invitation endpoint or tenant-admin self-service.

### Slice 5 — Runtime ingress integration
Only after verified principal, tenant authority, operation mapping, idempotency scope, and deadline behavior are implemented/tested. Enforce authorization before idempotency lookup and memory effect; preserve outcome-unknown semantics; no blind retry/replay.

Slices are gated. Completion of one does not authorize the next. Each needs exact diff review, applicable CI evidence, and explicit owner approval for scope expansion or consequential implementation decisions.

## 6. Open prerequisites

Authentication provider/deployment model; principal lifecycle and stable identifier authority; secure owner bootstrap; exact role-to-Core-operation mapping; PostgreSQL schema/constraints/grants/migration; numerical registry timeout/deadline/budget; durable administrative audit schema/retention; operator recovery evidence/escalation; resource quotas/concurrency/admission; backup/restore and evidence continuity.

## 7. Security and governance boundaries

Local/self-hosted only; no public/LAN listener; synthetic test data only; owner-held keys; no hosted service, production credentials/data/use; no automatic memory-effect replay; no merge/release/deployment authorization. Integrated independent human review remains at project end; ordinary CI and bounded technical review continue during development.

## 8. Completion criteria for this planning gate

Map every acceptance criterion to a test or justify N/A; verify Core operation-to-permission mapping against source; prove snapshot/revocation semantics implementable; select numerical deadlines through resource policy; define files/contracts/tests/stop conditions per slice; obtain separate owner approval for the first implementation slice.

## 9. Provenance

- Registry design PR #96, head `b23adc4242a68efa5bc93ec2065fccd986f24116`.
- Owner decisions PR #97, head `f2360d4679044d1d17c8ad73d1fb0653a7688c73`.
- Decision Register update commit `69b6660abc809311d51e260dcfb634b91b1f5a77`.

This document is a proposed plan only. It does not authorize schema, API, runtime, merge, release, deployment, or production use.
