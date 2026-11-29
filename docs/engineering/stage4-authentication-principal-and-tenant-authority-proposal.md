# Stage 4 Authentication Principal and Tenant Authority — Design Proposal

Status: **Partially owner-approved design direction; documentation only; no authentication provider selected; not runtime authorization or implementation approval.**

## 1. Purpose and boundary

This proposal resolves the next architectural question raised by the trusted-ingress/idempotency design: how INFINYX establishes a stable authenticated principal and an authorized tenant scope before it resolves or creates a retry-stable logical operation.

It is intentionally limited to identity and tenant authority. It does not select an identity provider, define a public authentication route, create database tables, add middleware, or connect the memory/audit runtime.

The approved client-provided idempotency-token direction remains unchanged:
- the client supplies an opaque token for one logical request and reuses it on retries;
- the token is not an authentication credential;
- the server authenticates and authorizes every attempt;
- the server scopes the token to verified principal, tenant, and operation definition;
- the server maps it durably to one internal `logicalOperationId`;
- each execution retains a distinct `executionId`.

## 2. Verified baseline and design inputs

The trusted-ingress proposal inspected the following source files on `integration/infinyx-core-runtime-v1`:
- `src/api/app.ts`, blob `dfa041a41f1da4043582d5b269ce5725bcfc8253`
- `src/server.ts`, blob `cdc11d6554e28a43702c5cca7d9cc663851cfe6a`
- `src/core/contracts.ts`, blob `a7cfa459f175eb8f101c334c3ec56a5d660e12d9`
- `src/core/protected-operation-executor.ts`, blob `903d8828dec3fc4d417b1aa8ef99aa0d5c8fcd6c`

The inspected baseline has no authenticated application route or authentication middleware in the described Express composition. `ProtectedOperationCaller.actorId` is caller-supplied and is not proof of identity. The protected-operation execution ID is created per invocation and is not a retry-stable logical request ID.

The project direction recorded for Stage 4 is local/self-hosted PostgreSQL, synthetic/test data only, and no hosted service or production credentials as part of this work. This proposal preserves those constraints.

## 3. Identity model: separate authentication from authorization

The runtime must not collapse these concepts into one caller-supplied string:

1. **Credential/session:** evidence presented by a caller and validated by a configured authentication mechanism.
2. **Authenticated principal:** a stable identity established by successful credential/session validation.
3. **Tenant selection:** the tenant context the request is asking to act within. This is a selector, not proof of membership.
4. **Tenant membership and authorization:** server-verified authority for that principal to perform the requested action in that tenant.
5. **Logical operation identity:** the retry-stable operation record resolved only after authentication and authorization.
6. **Execution identity:** the unique ID for one actual execution attempt.

An idempotency token, tenant ID, actor ID, email address, display name, or module-supplied field must never substitute for authentication.

## 4. Authenticated principal requirements

### 4.1 Stable subject key

The principal's external stable identity should be represented by the pair:

- configured identity authority / issuer;
- immutable subject identifier issued by that authority.

For federated OIDC-style identity, this normally means the validated `iss` + `sub` pair, interpreted only after issuer, signature, audience, expiry, and applicable token/session checks have succeeded.

Do not use email, display name, username, phone number, or other mutable profile attributes as the principal's durable key. Do not silently merge identities from different issuers because their email values match. Account linking, if ever required, must be a separate explicit and auditable process.

The application may assign its own internal principal UUID after successful identity resolution. That UUID is an internal reference; it does not replace the validated issuer/subject provenance.

### 4.2 Authentication validation

A selected mechanism must define and test:
- trusted issuer/authority configuration;
- signature or session verification and key rotation behavior;
- audience/client binding;
- expiry and not-before handling where applicable;
- issuer and subject validation;
- logout, revocation, and session invalidation semantics;
- clock-skew policy;
- failure behavior when identity metadata or key material is unavailable;
- safe handling of malformed, missing, or ambiguous credentials.

Authentication failure must fail closed before protected memory access and before idempotency lookup. Do not fall back to caller-supplied `actorId` or an unverified header.

### 4.3 Provider-neutral application boundary

**Recommendation:** define a narrow provider-neutral verified-principal interface at the ingress boundary, while selecting the concrete provider separately.

The application-facing result should be an immutable, server-created value containing only the minimum validated identity facts needed downstream, for example:
- internal principal reference;
- validated issuer identifier;
- validated stable subject identifier;
- authentication time / assurance facts only if required by policy;
- credential/session reference only if needed for revocation checks, never the raw credential.

The interface must not accept a preconstructed principal object from a request body, feature module, or arbitrary application caller. Only the trusted authentication adapter/composition may construct it.

Do not build a custom password, token-signing, or identity-provider system as part of this Stage 4 bridge. The selected provider and deployment model require a separate owner decision.

## 5. Tenant authority options

### Option A — trust tenant claims in the verified identity token

A verified token may contain tenant or organization claims.

Advantages:
- fewer online membership lookups;
- simple request context when claims are authoritative and current.

Risks:
- membership removal may not take effect until the token expires or is refreshed;
- role/permission changes can be stale;
- claim semantics and tenant lifecycle become tightly coupled to the identity provider;
- a token may be valid while the user's tenant membership has already been revoked in the application.

This option is acceptable only if claim freshness, revocation, issuer governance, and authorization semantics are explicitly guaranteed and tested.

### Option B — server-side membership registry

The identity token establishes the principal; an application-controlled membership authority determines which tenants the principal may access and with which permissions.

Advantages:
- membership and role changes can take effect at the next authorized request;
- tenant lifecycle and application permissions remain under application/owner control;
- the same model can work with different identity providers;
- audit and administration can use a single authoritative membership source.

Costs:
- requires a durable membership authority and availability policy;
- every protected request needs a bounded membership/authorization check;
- schema, provisioning, suspension, and administrative ownership must be designed.

### Option C — hybrid claims plus authoritative registry

Verified claims may provide identity and optionally a tenant-selection hint, but the server-side membership authority remains authoritative for membership and action permissions.

This reduces dependence on provider-specific tenant claims while retaining a clear source of truth for application authorization.

**Owner-approved decision: Option C, with the server-side membership registry authoritative.** A tenant claim may help select a candidate tenant, but it does not grant access by itself. The registry is the authoritative source for whether the principal is currently an active member and whether the requested operation is permitted.

This approval establishes the architecture direction only. It does not approve a concrete schema, provisioning workflow, authorization policy, provider, runtime implementation, or production deployment.

## 6. Per-request authorization and revocation semantics

Every request, including a retry carrying an existing idempotency token, must:
1. authenticate the caller again;
2. resolve the stable principal from the validated identity;
3. select the requested tenant context;
4. verify current tenant membership and membership status;
5. authorize the operation definition, action, and resource;
6. only then resolve the scoped idempotency record.

Do not treat possession of an earlier `logicalOperationId` or idempotency token as a bypass around current authorization.

### Membership changes while an operation is unresolved

If the principal is disabled, the session is revoked, or tenant membership is suspended/removed while an operation is unresolved:
- the ordinary caller must not receive operation details unless current policy still authorizes that disclosure;
- the operation must not be re-executed merely because the caller lost access;
- the unresolved durable record remains available for controlled recovery;
- any operator recovery path must be separately authenticated, narrowly authorized, and durably audited;
- operator recovery may classify or reconcile authoritative evidence, but must not silently replay a memory effect.

A membership change must not delete or expire an unresolved operation record in a way that permits a later retry to create a new logical ID for the same request.

## 7. Tenant selection and cross-tenant isolation

A tenant identifier supplied in a route, header, or request body is only a requested context. It becomes trusted only after the authenticated principal's current membership and operation permission are checked.

All durable operation lookups and uniqueness scopes must include the server-resolved tenant and principal scope, plus the operation definition. Avoid global lookups by raw token or internal ID where they can reveal cross-tenant existence.

Externally visible responses for missing, inaccessible, or cross-scope operation records should be indistinguishable where practical. Internal diagnostics may record a safe classification without storing credentials, raw tokens, or protected memory values.

The database must enforce tenant scoping as defense in depth where supported by the final schema and role model. Application filtering alone should not be the only control for a multi-tenant durable registry.

## 8. Local development and test identity

For automated tests and local integration tests:
- use synthetic principals and synthetic tenant memberships only;
- use deterministic test fixtures or test-only issuers/keys isolated to the test harness;
- ensure test identity material cannot be accepted by a production deployment;
- never put production credentials, real personal data, or long-lived secrets in the repository or CI;
- do not create a production-like bypass such as trusting arbitrary `X-Actor-ID` or `X-Tenant-ID` headers.

A local development authentication mode, if needed, must be explicitly gated to a local-only test configuration, fail closed outside that configuration, and be separately reviewed. This proposal does not authorize implementing such a mode.

## 9. Failure and availability behavior

The implementation must distinguish:
- authentication unavailable or unverifiable;
- principal authenticated but unknown to the application;
- tenant membership absent, suspended, or unavailable;
- authorization denied;
- operation registry unavailable;
- operation state unresolved.

An identity or membership lookup failure must not be treated as permission granted. An operation-registry lookup failure must not be treated as no prior operation. No memory side effect may begin until the required identity, tenant authorization, and durable operation resolution steps have succeeded.

Caching membership decisions, if later proposed, requires explicit freshness, invalidation, and revocation guarantees. The initial implementation should prefer correctness over speculative caching.

## 10. Acceptance criteria before runtime integration

1. A request without valid authentication cannot reach protected memory operations or idempotency lookup.
2. Principal identity is derived only from a successfully verified authentication result.
3. The durable external identity key is issuer + stable subject, not email or display name.
4. Different issuers with the same email cannot silently collapse into one principal.
5. Caller-supplied `actorId`, tenant IDs, module inputs, and arbitrary headers cannot create trusted identity or membership.
6. Tenant selection is checked against current authoritative membership on every request.
7. Suspended or revoked membership blocks ordinary operation access without deleting unresolved operation state.
8. Every retry re-authenticates and re-authorizes before resolving the existing operation.
9. Cross-tenant operation existence is not disclosed.
10. Membership/authentication outages fail closed and cause no memory side effect.
11. Operator recovery, if implemented, is separately authenticated, authorized, and audited; it cannot blindly replay effects.
12. Local/CI tests use synthetic identities and isolated disposable test material only.
13. No hosted provider, production credentials, public route, or production deployment is introduced by the test path.
14. Tests cover concurrent membership revocation and retry, issuer/subject collision cases, tenant mismatch, and registry unavailability.

## 11. Owner decisions still required

No runtime authentication or tenant integration should begin until the owner explicitly decides:

1. **Authentication mechanism/provider:** selected standard and concrete provider/deployment model; local/self-hosted constraints must be preserved.
2. **Principal lifecycle:** account provisioning, deactivation, identity linking, and recovery ownership.
3. **Tenant authority implementation details:** the owner has approved the server-side membership registry as authoritative. The concrete schema, registry API, provisioning workflow, administrative ownership, and operational controls remain open.
4. **Tenant lifecycle:** who creates tenants, invites members, grants roles, suspends membership, and performs emergency recovery.
5. **Authorization model:** role/permission granularity and the authority for operation-definition/resource permissions.
6. **Revocation freshness:** whether every request performs an online membership check and what bounded caching, if any, is acceptable.
7. **Operator recovery:** who may inspect/reconcile unresolved operations after principal or membership revocation, and under what audited procedure.
8. **Operational availability:** fail-closed behavior and acceptable outage behavior for identity and membership authorities.

These decisions are interdependent with the idempotency token mapping, audit retention, backup/restore, and resource/concurrency policies.

## 12. Explicit non-goals

This proposal does not:
- select or configure an identity provider;
- choose an OIDC/OAuth vendor or hosted service;
- create tenant, principal, or membership tables;
- add authentication middleware, routes, sessions, or credentials;
- trust caller-supplied actor or tenant headers;
- change `ProtectedOperationContext` or `MemoryPort`;
- connect the PostgreSQL audit adapter to runtime memory operations;
- implement operator recovery or memory-effect replay;
- authorize merge, release, deployment, or production use.

## 13. Source provenance

Baseline source references are recorded in the trusted-ingress proposal:
- `src/api/app.ts`: blob `dfa041a41f1da4043582d5b269ce5725bcfc8253`
- `src/server.ts`: blob `cdc11d6554e28a43702c5cca7d9cc663851cfe6a`
- `src/core/contracts.ts`: blob `a7cfa459f175eb8f101c334c3ec56a5d660e12d9`
- `src/core/protected-operation-executor.ts`: blob `903d8828dec3fc4d417b1aa8ef99aa0d5c8fcd6c`

Related design: `docs/engineering/stage4-trusted-ingress-and-idempotency-proposal.md` on `docs/stage4-trusted-ingress-idempotency-proposal`, head `684c5dbedeb4cb5ea4594d3e03a5a53ee7d12b60`.

This document is a design proposal based on the cited baseline. It is not an implementation, runtime test result, provider selection, tenant-schema approval, or production-readiness statement.


## 14. Owner decision record — authoritative tenant membership registry

Decision status: **Approved by the repository owner — architecture direction only.**

Decision:
- Use the hybrid identity/tenant model (Option C).
- The server-side membership registry is the authoritative source for current tenant membership and application permissions.
- A verified identity token may establish the authenticated principal and may carry a tenant-selection hint, but tenant claims alone do not grant application access.
- Each request, including every retry of an idempotent operation, must authenticate and check current membership and operation authorization before resolving the scoped idempotency record.
- Membership revocation must not delete unresolved operation state or cause a memory effect to be replayed.

Approval boundary:
- This is an owner-approved architectural direction, not approval of a concrete database schema, API, provisioning or administration workflow, role model, cache policy, identity provider, or runtime integration.
- Authentication provider/deployment model, principal lifecycle, tenant lifecycle/administrative ownership, permission granularity, revocation freshness, operator recovery, and availability policy remain open decisions.
- Implementation must remain local/self-hosted where applicable and use synthetic test data only until separately approved.
- This decision does not authorize merge, release, deployment, production credentials, or production use.

Recorded from the owner's explicit approval in the project conversation; recorded here for traceability.