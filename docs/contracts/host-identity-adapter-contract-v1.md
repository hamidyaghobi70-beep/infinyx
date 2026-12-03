# Host Identity Adapter Contract v1

Status: ARCHITECTURE CONTRACT — provider-neutral draft; not an implementation, security certification, or proof of ENG-002 criteria 53, 55, or 56.

## 1. Purpose and scope

Define the trusted host boundary that establishes an authenticated principal for CoreEngine diagnostics authorization and later host-owned audit/capability services.

The recommended federation standard is OpenID Connect (OIDC) over OAuth 2.0. OIDC establishes authentication; CoreEngine's authorization policy remains a separate, local decision. OAuth access tokens may be JWTs or opaque tokens. JWT is a token representation, not an authentication architecture by itself.

This contract does not select or configure an identity provider (IdP), create accounts, define user-facing login screens, or authorize production rollout. Provider-specific issuer, audience, client, key, session, and revocation settings remain deployment decisions.

## 2. Security invariants

1. A principal is established only from a host authentication context produced by a trusted, configured authentication middleware/adapter.
2. A caller-supplied `principalId`, request header, query parameter, module context value, or unverified token claim is never an identity proof.
3. Identity is namespaced by issuer and subject: the stable identity key is the validated pair `(iss, sub)`, optionally mapped to an internal immutable principal ID.
4. Authentication and authorization are distinct. A valid identity does not imply permission to read diagnostics.
5. Every diagnostics read performs current authorization checks, including runtime scope, role, requested fields, expiry, and revocation/freshness policy.
6. Missing identity, invalid credentials, unknown issuer/audience, stale or revoked session, malformed context, and provider errors fail closed.
7. Identity tokens, access tokens, refresh tokens, cookies, client secrets, private keys, and raw provider responses never enter logs, diagnostics snapshots, ModuleContext, or module-facing EventBus.
8. No authentication or authorization adapter grants operational mutation rights through the diagnostics read path.
9. This contract does not alter ENG-002 §7: Handler, Policy, and Delegate continue to share one absolute monotonic drain deadline; Module Cleanup remains outside it.

## 3. Trust topology

Expected request path:

```text
Client
  -> Host authentication middleware
       -> configured OIDC provider / token validation
       -> trusted AuthenticatedHostContext
  -> Host Identity Adapter
       -> immutable HostPrincipal
  -> CoreEngine diagnostics authorization
       -> role/field/scope/expiry/revocation decision
  -> allowlisted immutable diagnostics snapshot
```

CoreEngine must not parse arbitrary client credentials or discover issuers dynamically. Network-facing authentication belongs in the host/API layer. The CoreEngine boundary receives a typed, trusted context from the host adapter and independently applies its authorization policy.

## 4. OIDC validation requirements

For a JWT-based OIDC ID token or access token, the host authentication layer must:

- accept only explicitly configured issuer(s); compare issuer exactly;
- validate signature against trusted issuer metadata/JWKS and an explicit algorithm allowlist; reject `none`, algorithm confusion, unknown keys, and invalid signatures;
- validate the intended audience; validate `azp` where required for multi-audience tokens;
- validate `exp`, `nbf`, and applicable `iat` constraints with a documented, bounded clock-skew allowance;
- validate `nonce` for the OIDC authorization flow when applicable, and validate state/PKCE at the authorization-code flow boundary;
- require a non-empty stable `sub`; bind identity to exact `iss` + `sub`;
- enforce configured authentication assurance / authentication-age requirements if the deployment requires them;
- reject tokens from unconfigured tenants, issuers, clients, or audiences;
- avoid accepting an ID token as an API access token unless the host's protocol design explicitly makes that token valid for the API audience.

For opaque access tokens, use the configured provider's authenticated introspection mechanism and enforce active status, issuer/client binding, audience/resource, subject, expiry, and revocation. Never treat successful decoding or a successful network response alone as validation.

Provider metadata and JWKS must be fetched only from configured trust roots. Key rotation must be supported without accepting arbitrary key URLs supplied by a token. Cache lifetimes and stale-key behavior must be bounded and documented.

## 5. Host adapter interface

The concrete implementation should expose a narrow interface equivalent to:

- `resolveAuthenticatedPrincipal(requestContext): Promise<HostPrincipal | Denied>`
- `authorizeDiagnosticsRead(principal, runtimeScope, requestedFields): Promise<DiagnosticsGrant | Denied>`
- `isSessionOrGrantCurrent(principal, grant): Promise<boolean>`

Names are illustrative; adapt to repository conventions rather than copying them blindly.

`requestContext` must be a host-created, non-module-facing authentication context. The adapter must not accept a raw `principalId` as proof.

`HostPrincipal` contains only the minimum stable identity attributes:
- internal immutable principal ID;
- validated issuer and subject reference (or a privacy-preserving internal mapping);
- authentication/session identifier or revocation handle where needed;
- authentication time and absolute expiry;
- tenant/runtime boundary where explicitly configured.

It must not contain raw tokens, cookies, secrets, or the full unfiltered provider claims object.

The CoreEngine authorization result must be a narrow, immutable grant bound to:
- the authenticated principal;
- exact runtime scope;
- one enumerated role;
- a bounded list of permitted diagnostic fields;
- absolute wall-clock expiry and a corresponding monotonic deadline;
- a revocation/session version or equivalent freshness handle.

A grant is not transferable between principals or runtime scopes. It is not a bearer credential exposed to modules. The CoreEngine must validate all bindings on every read.

## 6. Role and field authorization

The role-to-field matrix is explicit and deny-by-default. The current proposed policy is:

| Role | Permitted diagnostic fields |
|---|---|
| `runtime_operator` | lifecycleState, blockerCodes, effectiveDrainDeadlineMs, deadlineSource, observedAt |
| `security_quality_reviewer` | all operator fields plus sanitizedCause |

No wildcard roles or wildcard fields are permitted. Unknown roles, duplicate fields, unknown fields, malformed field lists, and role escalation are denied.

The reviewer role grants read-only diagnostic visibility only. It does not imply permission to stop runtimes, mutate policy, inspect arbitrary audit payloads, or access resource handles. Any broader permission requires a separate contract and explicit policy.

## 7. Expiry, revocation, and freshness

- Authentication/session expiry and authorization-grant expiry are both enforced.
- Convert wall-clock expiry into a monotonic deadline at grant creation; use the monotonic deadline for in-process expiry comparisons.
- Recheck revocation/session validity on every diagnostics read, or use a documented bounded-freshness mechanism with an explicit maximum stale interval approved by the system owner.
- A provider timeout, introspection failure, unavailable revocation source, stale cache beyond its bound, or uncertain status results in denial.
- Logout and administrative revocation must invalidate the relevant session/grants within the documented bound.
- A long-lived host process must not retain an authorization decision indefinitely.

The deployment must choose and document its revocation mechanism: provider introspection, back-channel logout/session store, token-version lookup, or another verifiable provider-supported method. No specific provider behavior is assumed by this contract.

## 8. Failure behavior

| Condition | Required result |
|---|---|
| No trusted host auth context | Deny |
| Caller-supplied or forged principal identifier | Ignore as proof; deny absent trusted context |
| Invalid signature, issuer, audience, nonce, or token time | Deny |
| Unknown role, field, tenant, or runtime scope | Deny |
| Expired or revoked session/grant | Deny |
| Identity/revocation provider unavailable or malformed response | Deny |
| Grant principal/scope mismatch | Deny |
| Authorization field escalation | Deny |
| Diagnostics snapshot construction failure | Return no partial snapshot; deny/fail safely |

Error responses must not reveal whether a particular principal, tenant, runtime, or resource exists. Security-relevant denial events may be recorded through a separate host-owned security logging path, with credentials and sensitive claims redacted.

## 9. Module and data isolation

The following must remain host-owned and unavailable through ModuleContext, module-facing EventBus, handler/policy invocation context, or exported module APIs:

- OIDC client and provider SDK instances;
- token validators, introspection clients, and session stores;
- signing keys, client secrets, refresh tokens, access tokens, and ID tokens;
- raw authentication claims and raw provider responses;
- diagnostics authorizer, grant issuer, identity registry, and revocation internals;
- unrestricted diagnostics registries or active invocation records.

Modules receive neither identity proof nor diagnostics grants. A module cannot choose a principal, role, scope, field list, or authorization expiry.

## 10. Required verification

### Positive tests
- configured issuer, audience, signature, subject, and time claims validate;
- valid authenticated context maps to the expected internal principal;
- each role can read only its enumerated fields;
- valid scope and current grant produce an immutable, allowlisted snapshot.

### Negative and adversarial tests
- missing context, forged principal ID, forged headers, and mismatched issuer/subject;
- invalid signature, `alg=none`, unknown key, key-rotation edge cases, wrong issuer/audience/azp, expired/not-yet-valid token, nonce/state/PKCE failure;
- opaque-token introspection inactive, malformed, timed out, or unavailable;
- expired, revoked, logged-out, replayed, or stale session/grant;
- cross-tenant and cross-runtime-scope access;
- unknown role/field, duplicate field, role escalation, and malformed grant;
- provider/JWKS/introspection/revocation outage and stale-cache boundary;
- repeated diagnostics reads prove revocation is rechecked or bounded freshness is enforced;
- no token, cookie, secret, raw claim, stack, message, or arbitrary provider property appears in output or logs;
- module-context and EventBus inspection proves no identity/authentication internals escape.

Tests must use deterministic fakes for provider responses and controllable clocks; no arbitrary sleeps or live production credentials. At least one integration test must exercise the actual host middleware-to-CoreEngine path once a real provider is selected and configured.

## 11. Repository integration sequence

1. Identify the actual host authentication entry point and deployment model. The current architecture inspection found no authentication/session middleware in `src/api/app.ts`, and `src/server.ts` currently constructs `new CoreEngine()` without a trusted identity/authorization adapter.
2. Select an OIDC provider and record its issuer, audience/resource, client type, supported revocation/logout mechanism, key-rotation behavior, and operational ownership. Do not commit credentials.
3. Add host middleware that validates the protocol and creates the trusted context.
4. Implement the host identity adapter and explicit role/field authorization port.
5. Wire the adapter into server construction; never substitute a caller-provided principal ID or a test-only identity provider in production.
6. Add the positive, negative, adversarial, and host integration tests above.
7. Update criterion traceability with source symbols, test names, exact commit SHA, CI run, and independent reviewer disposition.
8. Request independent criterion-level review only after exact-head tests and CI pass.

## 12. Acceptance and governance

This contract closes no ENG-002 criterion by itself.

Criteria 53, 55, and 56 remain NOT PROVEN until a real host authentication path, trusted identity adapter, per-read authorization/revocation checks, negative tests, and exact-head CI are implemented and independently reviewed.

Criteria 02 and 49 may depend on the same trusted host identity foundation, but their durable audit persistence and Runtime Resource Capability Broker remain separate implementations and acceptance gates.

This document does not authorize implementation against a production IdP, credential provisioning, PR creation, changes to PR #17, merge, release, tag, publication, deployment, or runtime activation. ENG-002 §7 remains unchanged.
