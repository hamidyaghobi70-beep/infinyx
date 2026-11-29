# Stage 4 Trusted Ingress and Retry-Stable Idempotency — Proposal

Status: **partially owner-approved design direction; documentation only; not runtime implementation; not production authorization.**

## 1. Purpose and safety boundary

Define the minimum trusted request boundary required before a retry-stable `logicalOperationId` can be used by guarded memory and durable audit.

This proposal follows the owner-approved public error direction:
- preserve the Promise-based memory API;
- use the typed `MEMORY_OUTCOME_UNKNOWN` contract;
- never blindly replay an operation whose prior effect may have occurred.

That approval does not select an authentication provider, tenant model, token format, token retention period, cryptographic construction/key custody, or runtime integration design.

This document changes no application code, route, middleware, database schema, workflow, credential, or runtime behavior.

## 2. Verified current baseline

The following files were inspected on `integration/infinyx-core-runtime-v1`:

- `src/api/app.ts`, blob `dfa041a41f1da4043582d5b269ce5725bcfc8253`
- `src/server.ts`, blob `cdc11d6554e28a43702c5cca7d9cc663851cfe6a`
- `src/core/contracts.ts`, blob `a7cfa459f175eb8f101c334c3ec56a5d660e12d9`
- `src/core/protected-operation-executor.ts`, blob `903d8828dec3fc4d417b1aa8ef99aa0d5c8fcd6c`

Observed facts:

1. The current Express app installs JSON parsing, rate limiting, `GET /health`, a 404 fallback, and the error handler. It does not currently register an authenticated application route or authentication middleware.
2. The server composition constructs `CoreEngine` and starts the HTTP runtime. It does not construct a verified principal or tenant context.
3. `ProtectedOperationCaller.actorId` is explicitly caller-supplied authorization data; Core does not authenticate it. The current caller contract has no verified tenant/principal identity.
4. `ProtectedOperationContext.operationId` is created inside each `execute()` invocation. It is an attempt/execution correlation ID, not a retry-stable logical request ID.
5. The current `MemoryPort.read/write/delete` API does not carry either identity.

These observations describe the inspected branch and files. They are not a claim that no authentication code exists anywhere in every branch or external deployment.

## 3. Required trust model

The request path must distinguish three separate concepts:

- **Authenticated principal:** identity established by a selected, verified authentication mechanism.
- **Authorized tenant scope:** tenant membership/authority derived from verified claims or trusted server-side membership data, then checked for the requested action/resource.
- **Logical operation identity:** a retry-stable correlation/idempotency key scoped to that authenticated principal, tenant, and operation definition.

None substitutes for another. An idempotency token is not a credential. Possession of a token must never authenticate a caller or grant access to another tenant's operation.

### Trust rules

- Only trusted ingress middleware/composition may create the authenticated-principal and tenant context.
- Request-body fields, module inputs, `ProtectedOperationCaller.actorId`, and arbitrary policy attributes are not proof of identity.
- Modules must not be able to set or overwrite principal, tenant, or logical operation identity.
- Every operation lookup must first authenticate and authorize the caller, then scope the lookup to the verified tenant, principal, and operation definition.
- Unknown, malformed, expired, or unverifiable authentication must fail closed before memory access.
- Error responses must not reveal whether an operation ID exists for another tenant or principal.

## 4. Proposed request flow (conceptual)

1. Receive request over the configured trusted transport boundary.
2. Authenticate the caller using an owner-selected mechanism and validate issuer, audience, expiry, signature/session state, and required claims according to that mechanism.
3. Resolve tenant membership from verified claims or a trusted server-side membership lookup. Do not trust a tenant ID supplied only in the body or header.
4. Authorize the principal for the tenant, operation definition, action, and resource.
5. Read the idempotency token from the owner-selected request channel (if a client token is selected, a dedicated header is preferable to a body field).
6. Validate token syntax and size; bind it to the authenticated principal, tenant, operation definition, and a canonical request fingerprint.
7. Resolve or create the durable logical-operation record under a uniqueness constraint for that scope. Same scoped token + same fingerprint resolves the same logical operation; same token + different fingerprint is a conflict.
8. Pass a trusted, immutable operation context to the guarded-memory boundary. The module cannot construct or mutate it.
9. Keep `ProtectedOperationContext.operationId` as a per-attempt ID. Do not redefine or reuse it as the logical ID.
10. Before any memory side effect, resolve existing audit state for the logical ID. Unresolved/unknown state blocks another effect attempt.
11. Return a generic, safe outcome. Do not include raw token, memory payload, SQL, credentials, or cross-tenant existence information.

This is a target flow, not a claim that these steps currently exist.

## 5. Idempotency token options

### Option A — client-provided idempotency token (candidate default, pending approval)

The client sends a high-entropy opaque token for one logical request and reuses it on retries. The server scopes it to the authenticated principal, tenant, and operation definition, and binds it to a canonical request fingerprint. The external token is not itself the internal `logicalOperationId`: on first admission, the trusted server creates one internal UUID and durably maps the scoped token to that UUID. Every retry resolves the same mapping. This preserves the current UUID-shaped internal audit/error contract without generating a fresh logical ID for each HTTP attempt.

Advantages:
- A retry after a lost response or process restart can present the same token.
- The server does not need to guess whether a newly arrived request is a retry.
- A fresh HTTP attempt does not silently create a new logical operation.

Risks and requirements:
- The token is untrusted input, not authentication.
- It must be length/format bounded and treated as sensitive correlation material.
- A token must not be reusable across tenants, principals, or operation definitions.
- Reuse with a different canonical request must be rejected.
- The durable mapping and uniqueness rules must survive process restart.
- Expiry and token reuse must be explicit; silent early expiry can turn a retry into a second side effect.

### Option B — server-generated ID without a client retry token

A server-generated random ID can identify a request within one accepted server execution, but by itself it cannot correlate a client retry after the response is lost or the server restarts.

This option is insufficient for the required retry-stable semantics unless another trusted upstream system supplies and preserves the logical request identity. Do not present a per-HTTP-request UUID as durable idempotency.

### Option C — trusted upstream request identity

An authenticated gateway or upstream orchestrator may supply a stable request identity if the server verifies the gateway boundary, integrity, scope, and persistence guarantees. A plain forwarded header from an untrusted network is not sufficient.

This option requires evidence about the upstream trust boundary and operational behavior before adoption.

**Owner decision (2026-11-29): Option A is approved as the token-source direction.** The client supplies one opaque idempotency token per logical request and must reuse it for retries. The server remains authoritative: it authenticates and authorizes each attempt, scopes the token to verified principal + tenant + operation definition, binds it to a canonical request fingerprint, and creates/resolves the internal UUID `logicalOperationId` durably. The external token is never an authentication credential and is never accepted as a trusted internal operation ID.

This approval selects only the token-source direction. It does not approve a specific header name, syntax/entropy parameters, fingerprint or keyed-digest algorithm, key custody/rotation, expiry/retention, authentication provider, tenant authority, quotas, or schema. Those remain explicit design gates. It does not authorize runtime wiring until those dependencies and the atomic token-to-audit-record creation protocol are designed and tested.

## 6. Canonical request binding

The durable record must prevent a caller from reusing the same scoped token for a different operation.

### External token versus internal logical ID

Keep these identities distinct:
- **External idempotency token:** untrusted client/upstream input, scoped by verified principal, tenant, and operation definition. It is not an authentication factor and need not be a UUID.
- **Internal logicalOperationId:** server-generated UUID created exactly once when the scoped token is first durably admitted. This is the identity passed to the audit adapter and exposed in the typed outcome-unknown contract only to an authorized caller.
- **executionId:** existing per-attempt UUID created for each admitted protected-operation execution.

The mapping from scoped token digest + canonical fingerprint to internal logicalOperationId must be durable and concurrency-safe. Creation of that mapping and creation of the corresponding audit operation record must be atomic in one database transaction, or use a separately proven recoverable protocol that cannot leave a token mapped to a missing audit operation or an audit operation unreachable from its token. A process crash between two non-atomic inserts must not cause a retry to mint a second logical ID.

Do not persist the raw external token in ordinary audit rows or logs. Prefer storing a keyed digest scoped to the verified identity and operation. The digest algorithm, key custody, rotation, and restore compatibility are owner/security-review decisions; do not silently choose them. The internal UUID is not a secret and is not an authorization credential.

The canonical fingerprint should cover only stable, semantically relevant request fields, such as:
- verified tenant/principal scope (or an unambiguous scoped-key namespace);
- protected operation definition and action;
- normalized memory address;
- canonicalized input/value identity required to distinguish the requested effect;
- an explicit canonicalization version.

Do not store raw memory values in audit metadata merely to compare retries. Prefer a carefully designed cryptographic fingerprint over a canonical representation, with a versioned algorithm and strict data-minimization rules. Hashing low-entropy or sensitive values can still leak information through guessing; the exact fingerprint design and keying strategy require a security review and owner decision.

The implementation must define canonicalization for object key order, Unicode normalization, number representation, omitted/default fields, and schema version. Ambiguous or lossy canonicalization is not acceptable.

A fingerprint match is not authorization. Authentication and authorization must be repeated for every incoming request.

## 7. Durable storage and concurrency requirements

Before memory runtime wiring, the durable operation registry/audit model must establish:

- a uniqueness constraint on the scoped logical identity;
- atomic insert-or-resolve behavior for concurrent first attempts;
- same identity + same canonical fingerprint returns the same operation record;
- same identity + different fingerprint returns a generic conflict;
- lookups always include verified tenant/principal/operation scope;
- unresolved records remain unresolved until authoritative evidence permits a terminal fact;
- terminal outcomes cannot be overwritten;
- expiry/reuse cannot occur while an operation is unresolved or inside the approved retry/recovery window;
- retention/deletion rules are consistent with the approved retention and backup policies.

A process-local map, in-memory cache, or UUID generated per attempt is not sufficient as the authority for retry identity.

Do not claim exactly-once effects. The audit database and memory backend are separate transactional systems unless a separately proven atomic design is introduced.

## 8. Error and response behavior

The approved `MEMORY_OUTCOME_UNKNOWN` public contract remains the default for ambiguous outcomes.

- The error may expose a safe logical operation correlation ID only to the already-authorized caller.
- It must not expose whether another tenant's ID exists.
- A caller may retry status resolution with the same identity.
- A write/delete must not be reissued while the prior operation remains unresolved.
- A terminal prior operation must not execute the memory store again.
- Do not return a prior read value unless a separate protected result-retrieval contract is designed and approved.
- Authentication failures, authorization failures, malformed tokens, and cross-scope collisions should use generic externally safe responses that do not disclose internal state.

Transport status codes, retry-after semantics, and client SDK behavior remain separate decisions.

## 9. Abuse, resource, and privacy controls

Any implementation must include bounded token length, request size, per-principal and per-tenant rate limits, bounded lookup cost, deadlines, and concurrency limits. Exact numeric quotas belong to the resource/concurrency policy and require owner approval.

Logs and metrics must not contain bearer tokens, raw idempotency tokens, memory values, serialized request payloads, credentials, or raw SQL. Use safe classifications and appropriately scoped correlation identifiers.

The design must account for:
- token guessing and cross-tenant enumeration;
- concurrent duplicate submissions;
- same-token/different-payload conflicts;
- replay after process restart;
- delayed retries after expiry;
- authentication revocation between attempts;
- tenant membership changes between attempts;
- database unavailability during lookup or registration;
- client timeout while server work continues;
- backup restore that may restore an older idempotency registry state.

A restored database must not silently permit an already-applied operation to be executed again. Backup/restore and idempotency retention must be designed together.

## 10. Acceptance criteria before runtime integration

1. Unauthenticated requests cannot reach protected memory operations.
2. Principal identity is derived only from a verified authentication result.
3. Tenant scope is derived from verified claims or trusted membership data and checked for every request.
4. Caller/module-supplied actor or tenant fields cannot override trusted identity.
5. The external idempotency token is not treated as an authentication credential, and the raw token is not persisted in ordinary audit rows or logs.
6. Same principal + tenant + operation + external token + canonical fingerprint resolves the same internal logicalOperationId across retries and process restarts.
7. Same scoped token with a different canonical fingerprint is rejected without disclosing protected payload details.
8. A token from another principal/tenant cannot reveal or mutate the original operation.
9. Concurrent first submissions create exactly one logical-operation record.
10. Every admitted execution has a distinct execution ID while retries retain the same logical operation ID.
11. An unresolved prior operation blocks another memory side effect.
12. An unavailable lookup is never treated as not-found.
13. Terminal operations never invoke the memory store again.
14. Expiry/reuse is blocked while unresolved and follows an approved retry/recovery retention window.
15. Rate limits, deadlines, and concurrency limits bound registration and lookup work.
16. Logs, errors, and metrics do not expose tokens, memory payloads, credentials, or cross-tenant existence.
17. Restore testing demonstrates that recovery cannot silently forget an operation whose effect may already have occurred.
18. Tests use synthetic data and disposable local PostgreSQL only.

## 11. Owner decisions required

No runtime implementation should begin until the owner decides:

1. **Authentication mechanism:** what verifies the principal (for example, a selected OIDC/OAuth provider, a first-party session system, or a trusted upstream gateway)? No provider is assumed here.
2. **Tenant authority:** are tenant memberships sourced from verified identity claims or a server-side membership registry? Who owns provisioning and revocation?
3. **Token source:** RESOLVED — client-provided idempotency token, reused unchanged for retries; trusted server maps it to the internal logical ID. A different token source requires a new owner decision.
4. **Token format and scope:** syntax, entropy/length constraints, namespace, and whether one token can cover one operation definition only.
5. **Fingerprint and token-digest design:** canonicalization version, cryptographic construction, keyed-digest choice, key rotation, and restore compatibility.
6. **Key custody:** where any fingerprint/HMAC key lives, who controls rotation, and how restore/recovery handles key versions.
7. **Retention and expiry:** minimum retry window, unresolved-operation retention, terminal record retention, and safe reuse rules.
8. **Transport contract:** header name, proxy trust configuration, TLS termination boundary, and response mapping.
9. **Rate and resource limits:** concrete quotas and concurrency/deadline values consistent with the resource policy.
10. **Operational ownership:** who handles unresolved operations, authentication outages, membership revocation, and restore reconciliation.

The proposal intentionally does not select values for these decisions.

## 12. Explicit non-goals

This proposal does not authorize:
- selecting or configuring an identity provider;
- adding authentication middleware or public API routes;
- creating tenant tables or changing database schema;
- adding logicalOperationId to runtime contracts;
- wiring PostgreSQL audit into GuardedMemoryPort;
- retrying or replaying memory writes/deletes;
- using production credentials or real personal/customer/financial data;
- deployment, release, or merge of any existing Draft PR.

## 13. Source provenance

Inspected source blobs:
- `src/api/app.ts`: `dfa041a41f1da4043582d5b269ce5725bcfc8253`
- `src/server.ts`: `cdc11d6554e28a43702c5cca7d9cc663851cfe6a`
- `src/core/contracts.ts`: `a7cfa459f175eb8f101c334c3ec56a5d660e12d9`
- `src/core/protected-operation-executor.ts`: `903d8828dec3fc4d417b1aa8ef99aa0d5c8fcd6c`

This is a design proposal and source-level assessment. It is not an implementation, test result, independent approval of an authentication provider, or production-readiness statement.


## 14. Owner decision record — client-provided idempotency token

On 2026-11-29, the owner approved the client-provided idempotency-token direction after reviewing the recommendation.

Approved boundary:
- A client supplies an opaque token for one logical request and reuses exactly that token for retries.
- The token is untrusted input and never authenticates the caller.
- The trusted server authenticates and authorizes every attempt, scopes the token to verified principal, tenant, and operation definition, and binds it to the canonical request fingerprint.
- The server creates the internal UUID `logicalOperationId` once and stores a durable mapping. The external token is not itself the internal ID.
- Each execution retains its own `executionId`; the existing `ProtectedOperationContext.operationId` remains per-attempt.
- Unresolved operations are not replayed; a retry resolves the same operation record first.

Not approved by this decision:
- authentication provider or tenant membership authority;
- token header name, exact format, entropy/length values, or transport/proxy trust configuration;
- canonicalization and fingerprint construction, keyed digest/HMAC algorithm, key custody or rotation;
- database schema or atomic persistence implementation;
- expiry, reuse, and retention windows;
- rate limits, quotas, deadlines, and concurrency limits;
- runtime wiring, release, deployment, or merge.

Implementation remains blocked until these interdependent security and durability decisions are specified, reviewed, and covered by tests. This decision is not a production-readiness approval.
