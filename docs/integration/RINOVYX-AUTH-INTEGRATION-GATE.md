# Rinovyx authentication integration gate for Qwen

Status: BLOCKED FOR PUBLIC OR PRODUCTION DEPLOYMENT

This gate records the boundary between the Qwen provider integration and the platform identity/security capabilities. It does not introduce a new identity provider or claim that the platform identity system is already implemented.

## Verified repository state

- The active `main` branch contains a strategy document describing Identity Management, Authentication, Authorization Engine, and Tenant Isolation as required platform components.
- That same strategy document explicitly says complete authentication, global authorization, and complete tenant isolation must not be considered implemented without separate evidence.
- The Qwen integration branch adds a standalone RS256 JWT verifier. It validates signature, issuer, audience, subject, tenant claim, and token time claims.
- The Qwen verifier does not resolve `sub` to an internal platform user, query tenant membership, check a tenant role, establish PostgreSQL RLS context, or bind authorization to a database transaction.
- Therefore, a valid signature over a caller-provided `tenant_id` is not proof that the subject belongs to that tenant.

## Required integration contract

Before the Qwen route can be exposed beyond isolated testing, the platform must supply an authenticated principal from its own identity boundary. The Qwen route must not define a parallel user directory or trust a tenant claim as authorization.

The completed integration must:

1. Authenticate through the platform's selected OIDC/BFF or other explicitly approved identity boundary.
2. Resolve the external identity by the exact trusted issuer and stable subject to an existing internal user. Unknown, disabled, suspended, or revoked identities must fail closed.
3. Establish a durable, revocable platform session and apply the platform's CSRF/origin rules wherever cookie-based browser sessions are used.
4. Resolve the requested tenant independently from authentication, then prove the internal user has an active membership in that tenant.
5. Apply the existing platform role and permission policy. Never infer tenant roles from arbitrary token claims or identity-provider groups.
6. Establish tenant database context and RLS inside the same transaction that verifies membership and performs tenant-scoped work.
7. Pass a server-verified principal and authorized tenant context to the chat handler. The provider client must never receive caller-controlled identity or tenant metadata as an authorization decision.
8. Keep rate limits, audit events, secret redaction, request bounds, and provider timeouts at the server boundary.
9. Use the same authorization path for Qwen and any future model provider; provider selection must not bypass identity or tenant checks.

## Verification required

- Unit tests for unknown and revoked identities, wrong issuer/audience, invalid signatures, expired sessions, missing memberships, inactive memberships, and insufficient roles.
- PostgreSQL integration tests proving RLS isolation and transaction-bound membership checks for at least two synthetic tenants.
- OIDC integration tests using a disposable identity provider and synthetic users; no real user credentials.
- Tests proving anonymous requests and forged tenant claims cannot reach the model provider.
- Tests proving revocation takes effect before further provider calls.
- CI evidence for typecheck, unit tests, database/RLS integration, and identity-provider interoperability.
- A separate security review before any public deployment or release approval.

## Current safe operating boundary

- Keep the Qwen integration branch and pull request in draft.
- Keep the public `/api/chat` route unavailable unless the platform identity adapter and all required checks are implemented.
- Use only synthetic identities and non-sensitive prompts in isolated tests.
- Do not provision Neon Auth, replace the platform identity design, weaken authentication, or add a second user/tenant authority as a shortcut.
- Do not merge, deploy, or route production traffic based only on the provider unit tests.

## Exit criteria

This gate may be changed from BLOCKED only when the repository contains the actual platform identity/session/membership integration and the verification evidence above passes. Provider connectivity by itself is not sufficient.
