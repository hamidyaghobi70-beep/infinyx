# Tenant Invitation Lifecycle V1 — Security Design

- Status: DESIGN BASELINE ONLY — INVITATION ROUTES NOT ENABLED
- PR: #143 (Draft)
- Scope: invitation creation, revocation, and acceptance for tenant membership
- Existing schema: migration 003; append-only retention protections: migration 021

## Existing database contract

Migration 003 already defines:

- `tenant_invitations` with tenant scope, identity type (`email` or `phone`), a 32-byte identity fingerprint and key version, a 32-byte token hash and key version, an allow-listed role (`admin`, `manager`, `editor`, `viewer`), pending/accepted/revoked/expired states, expiry, actor metadata and optimistic version.
- `tenant_invitation_audit_events` with append-only lifecycle outcomes and correlation IDs.
- `tenant_invitation_delivery_outbox` with AES-GCM envelope fields for deferred delivery. The outbox is not a license to send messages; no delivery provider is configured.
- Forced tenant RLS and a SECURITY DEFINER token-to-tenant lookup function. The function is explicitly revoked from PUBLIC; its narrow runtime-role grant must be verified before acceptance can run.

Migration 021 makes invitation audit events append-only and prevents invitation row deletion. The schema's deferred constraint trigger requires a matching successful audit event in the same transaction for every state transition.

## Required API contract

All management endpoints must be mounted only behind the verified session principal and must use the existing tenant transaction and authorization boundary.

- `POST /tenant/invitations`: require `tenant.members.manage`; validate normalized identity, role allow-list and bounded expiry; reject owner invitations; create a random single-use bearer token; store only its cryptographic hash and key version; write the creation audit event in the same transaction. Return the raw token at most once only if a reviewed delivery contract explicitly requires it. Never log it.
- `GET /tenant/invitations`: require `tenant.members.read`; return metadata only, never token hashes, identity fingerprints, ciphertext, or raw secrets.
- `POST /tenant/invitations/:invitationId/revoke`: require `tenant.members.manage`; lock the row, allow only pending-to-revoked, increment version, write the successful audit event and update in one transaction. Replays must be recorded as denied/no-op without changing history.
- `POST /tenant/invitations/accept`: require a verified authenticated principal. The tenant must be resolved only from the token hash through the dedicated lookup function; never accept tenant ID, user ID, OIDC subject, or role as trusted request authority. Lock and consume the pending, unexpired invitation atomically; verify the authenticated user's identity against the stored identity fingerprint using the active versioned identity key; create the internal-user membership using the invitation's pre-authorized role; write invitation and membership audit events in the same transaction.

## Cryptographic and concurrency requirements

1. Token: at least 256 bits from the platform CSPRNG; strict canonical encoding; SHA-256 hash at rest; constant-time comparison where application comparison is needed; one-time consumption and replay denial.
2. Identity: normalize email/phone with a single reviewed canonicalization contract, then HMAC with a dedicated versioned identity key. Do not store plaintext identity in invitation rows or logs.
3. Key separation: token hashing, identity fingerprinting, and outbox encryption use distinct keys and explicit key versions. Do not reuse session encryption keys. Missing/unknown key versions fail closed.
4. Delivery: outbox payload must contain only the minimum delivery material and be authenticated with tenant/invitation AAD. Worker leases, retry ceilings, dead-letter handling, redaction and key rotation must be specified before enabling delivery. No provider is configured; do not send external messages.
5. Concurrency: use `SELECT ... FOR UPDATE` and version-checked updates. Concurrent acceptance/revocation must have exactly one winning transition; all losing attempts must be denied and auditable.
6. Expiry: acceptance must check `expires_at > now()` inside the locked transaction. A cleanup job is not the security boundary.
7. Audit: append-only audit row and lifecycle update must commit atomically. No direct DELETE or out-of-transaction audit writes.
8. Tenant isolation: all reads/writes after token-based tenant resolution run with transaction-local `app.tenant_id`; token lookup is the only pre-RLS resolution step and must be narrowly granted to the application role.

## Role governance

The invitation schema excludes `owner` already. Preserve that invariant. The initial role matrix is owner/admin/manager/editor/viewer, but invitation creation may issue only admin/manager/editor/viewer. Role assignment must be authorized by the approved membership-management policy; owner transfer and owner replacement remain separate governance operations and are out of scope.

## Implemented cryptographic building blocks (not wired to runtime)

- `src/security/tenant-invitation-crypto.ts` provides 256-bit opaque token generation, canonical SHA-256 token digests (format version 1), versioned HMAC-SHA-256 identity fingerprints, and AES-256-GCM outbox envelopes.
- The identity-fingerprint helper uses an explicitly injected versioned keyring. Email normalization preserves the local-part and IDNA-normalizes/lower-cases the domain; phone input must already be canonical E.164.
- Outbox encryption authenticates both tenant ID and invitation ID as associated data. The helper does not enqueue, decrypt, deliver, or log messages on its own.
- The token digest's version 1 identifies the digest format, not a secret-key version. The current helpers do not provision keys or enforce cryptographic key separation between identity fingerprinting and outbox encryption; production wiring must supply distinct dedicated keys and explicit rotation/recovery procedures.
- Unit tests cover token opacity/digest, identity fingerprint versioning and mismatch, E.164 validation, authenticated outbox context and missing key versions. These are unit-level checks, not end-to-end invitation lifecycle or database integration evidence.

## Implementation blockers to close before enabling routes

- Verify the production application database role has only the required EXECUTE grant on `lookup_tenant_for_invitation_token(bytea)`, plus least-privilege table grants; PUBLIC must remain revoked.
- Wire the existing identity-fingerprint helper into an approved identity-proof contract. A verified OIDC email/phone claim and its provider trust policy must be explicitly configured; an OIDC subject alone does not prove ownership of the invitation identity.
- Implement separate invitation identity-fingerprint and outbox-encryption key handling with explicit key IDs/versions, rotation and recovery behavior. Do not reuse session keys or silently use one key for multiple purposes.
- Define delivery provider, consent/notification behavior, privacy retention and abuse/rate-limit policy before enabling delivery.
- Add real PostgreSQL integration tests for concurrent acceptance, accept-vs-revoke, expiry, replay, identity mismatch, cross-tenant isolation, audit-trigger enforcement, outbox secrecy and key-version failures.

Until these gates are closed, the existing schema, cryptographic helpers and `withInvitationTenantTransaction` helper are foundations only. Do not expose invitation routes, create live invitations, return invitation tokens, enqueue delivery, or claim the lifecycle is implemented.
