# RINOVYX Platform Finance Database Role Boundary 001

Status: implementation candidate; private validation only.

## Purpose

Migrations 039, 046, and 050 originally granted the ordinary `infinyx_app` role direct EXECUTE on twelve platform-finance SECURITY DEFINER functions. Those functions compare the supplied actor UUID with `app.user_id`, but an SQL caller using the ordinary app role can set that custom GUC itself. The API's verified-session and fresh-MFA checks do not protect a direct SQL invocation.

Migration 052 removes EXECUTE from `PUBLIC` and `infinyx_app`, creates a non-login, non-superuser, NOBYPASSRLS group role named `infinyx_platform_finance_api`, and grants all twelve finance entry points only to that group role. It refuses to adopt an existing group role with unsafe attributes and verifies that `infinyx_app` is not a member.

## Runtime connection boundary

The API must use two different PostgreSQL logins:

- The ordinary `DATABASE_URL` login remains a member of `infinyx_app` and must not be a member of `infinyx_platform_finance_api`.
- The optional `PLATFORM_FINANCE_DATABASE_URL` login must be a member of `infinyx_platform_finance_api`, must not be a member of `infinyx_app`, must be LOGIN, and must have NOBYPASSRLS.

The finance pool is passed only to the platform-finance router. If `PLATFORM_FINANCE_DATABASE_URL` is absent, all `/platform` finance routes return 503; the router never falls back to the ordinary application pool. When configured, startup verifies the session login's role memberships and attributes before accepting traffic. The migration creates no login, password, secret, or membership grant. Provision the finance login separately and grant it membership only after the schema migration has been reviewed and applied in the intended environment.

The finance login is a narrowly trusted backend credential. Keep it out of browser/mobile clients, logs, support bundles, and the ordinary application connection configuration. Rotate it using the deployment's approved secret-management procedure.

## PostgreSQL validation

`test/security/platform-finance-db-role.integration.test.ts` runs against the disposable CI PostgreSQL service after all migrations. It creates two temporary LOGIN roles:

1. An ordinary app login that is a member of `infinyx_app`. The test attempts to spoof `app.user_id` and confirms direct execution is denied with SQLSTATE 42501.
2. A finance login that is a member of `infinyx_platform_finance_api` only. It confirms the intended finance function is callable and the login has neither BYPASSRLS nor app-role membership.

The suite also checks effective EXECUTE privileges for all twelve finance functions and confirms that the two upload clean-state transition functions remain unavailable to the ordinary app role and PUBLIC.

These tests use only the ephemeral PostgreSQL database created by CI. They do not connect to a user, staging, or production database.

## Explicit residual security limits

- The dedicated database login isolates privileged SQL from the ordinary app credential; it is not itself proof of fresh MFA. Migration 053 now places a database-verifiable, short-lived, transaction-bound assertion gate in front of all ten financial data/mutation entry points. The gate remains inactive until the API signing key and matching database key row are provisioned through an approved secret path and the full negative/replay suite passes.
- The HTTP API requires fresh MFA for all cross-tenant finance reads (`platform.finance.payment.read`, `platform.finance.settlement.read`, and `platform.finance.buyer.payment.read`) as well as payment-review mutations. The database verifier independently checks the signed assertion, exact permission/operation/resource, transaction/backend binding, and live session state. No signing secret has been provisioned, so the system currently fails closed rather than enabling finance operations.
- No finance login is provisioned by migration 052. Until a separately managed login is configured through `PLATFORM_FINANCE_DATABASE_URL`, platform finance endpoints stay unavailable.
- Product-image and buyer-receipt uploads remain disabled. Migration 051 continues to revoke ordinary-app EXECUTE on the clean-state transition functions. No dedicated scanner/verifier database identity, immutable attestation store, exact-object digest binding, replay-safe completion protocol, or recovery worker is introduced by this change.
- No migration has been executed against a non-disposable database. No live payment, seller settlement, file upload, deployment, merge, or release is authorized by this work.

## Required design for the next database-MFA change

Migration 053 is the current implementation candidate for closing the direct-SQL gap. The following is its mandatory design and independent-validation contract. The API's existing fresh-MFA gate covers the seven approved cross-tenant finance permission scopes; the database assertion closes the direct-SQL bypass for the ten data-bearing/mutating functions, not the two non-data authorization/audit control functions:

1. **Trusted assertion issuer.** Only the authenticated API process may mint a versioned, cryptographically authenticated assertion after validating the OIDC issuer, audience, subject, `auth_time`, configured `acr`/`amr`, session binding, and freshness. The signing key must be a dedicated 256-bit secret, separate from database credentials, session encryption, transaction encryption, and rate-limit keys. It must never be returned to clients, logged, or stored in a table readable by the finance login.
2. **Bound claims.** The signed payload must include a fixed issuer and audience, user UUID, opaque session identifier or its digest, exact finance permission scope, OIDC authentication time, issued-at and expiry times, a cryptographically random nonce, and a format version. Reject unknown versions, malformed/non-canonical encodings, mismatched identities or permissions, future timestamps, expired assertions, and lifetimes above the configured short maximum. Do not accept an actor ID or permission supplied only by an unsigned request field.
3. **Database-side verification.** A narrowly scoped SECURITY DEFINER verifier, owned by the existing protected finance executor, must verify the signature using a secret unavailable to `infinyx_platform_finance_api`, validate all claims against database time and the expected actor/permission/operation/resource, compare the session digest to the active `web_sessions.session_id_hash`, require `revoked_at IS NULL` and unexpired idle/absolute session deadlines, and confirm the user account remains active. It must lock the active identity lifecycle and user session generation first, then lock the account/session rows in the same order as revocation flows so logout, account suspension, or identity revocation cannot race a successful finance operation. Extend the executor's column-level SELECT grants only for the session fields required for these checks. Fail closed if its cryptographic dependency or secret is unavailable. The verifier must not trust `app.user_id`, `app.mfa_*`, or any other custom GUC as proof. If a database extension such as pgcrypto is selected, extension availability and exact version must be asserted in disposable CI and deployment preflight; do not silently fall back to application-only verification.
4. **Single-use transaction binding.** Bind every assertion to the full PostgreSQL transaction ID returned by `pg_current_xact_id()` (PostgreSQL 13+) and the backend PID observed after `BEGIN`; the API obtains these values on the exact finance-pool connection before asking the trusted issuer to sign. The database verifier compares both claims with the current transaction and backend, as well as actor and permission. Record the assertion JTI and exact operation scope in a protected table with a unique constraint inside that transaction, so a second use in the same transaction is rejected. Because PostgreSQL transaction IDs are not rolled back/reissued for an aborted transaction, a retry starts with a different transaction ID and the old assertion cannot be replayed after rollback. Require a fresh assertion for each new transaction. Do not treat a transaction-local nonce row alone as durable replay protection; its rollback is safe only because the signed assertion is bound to the aborted transaction ID. Assert the supported PostgreSQL major version at migration/preflight and fail closed if transaction-ID binding is unavailable.
5. **Complete function coverage and control-function separation.** The ten functions that return cross-tenant financial data or mutate financial/payment state must enforce the verifier contract themselves, or be unreachable except through a single database wrapper that does:
   - `platform_verify_payment(uuid, uuid)`
   - `platform_reject_payment(uuid, uuid, text)`
   - `platform_list_payment_submissions(uuid)`
   - `platform_get_payment_submission(uuid, uuid)`
   - `platform_list_settlements(uuid)`
   - `platform_list_seller_payment_instructions(uuid)`
   - `platform_review_seller_payment_instruction(uuid, uuid, text, text)`
   - `platform_list_buyer_payment_receipts(uuid)`
   - `platform_get_buyer_receipt_content_ref(uuid, uuid)`
   - `platform_review_buyer_payment_receipt(uuid, uuid, text, text, uuid)`
   
   The other two functions in Migration 052, `platform_check_permission(uuid, text)` and `platform_record_authorization_denial(uuid, text, text)`, are authorization/audit control functions, not financial-data entry points. They remain separately permissioned and must not return financial records; they do not require a finance assertion, because the API needs to perform the permission check before minting the assertion and must still be able to record an MFA denial. Direct calls to any of the ten financial functions using the finance LOGIN without a valid assertion must fail with SQLSTATE 42501. Do not rely solely on the Express router guard.
6. **Safe API transaction flow and session binding.** Preserve the existing order for non-data authorization: begin the transaction, establish the trusted principal GUC, call `platform_check_permission`, and record a denial if needed. Only after permission is allowed and the API's fresh-MFA check succeeds may the API obtain `pg_current_xact_id()` and `pg_backend_pid()` on that same checked-out connection, mint the assertion, and invoke the selected financial function with a parameterized assertion argument. Clear request-local material before returning the pooled connection. Do not put bearer assertions in SQL logs, application logs, traces, or error responses. A pooled connection must never carry an assertion into another request.
   
   The trusted web-session path now carries `sessionBindingDigest` as 64-character lowercase hex: `PostgresWebSessionStore.findActive` derives the SHA-256 digest from the opaque cookie ID it has just used to resolve an active database session; `VerifiedWebSessionIdentity` requires the digest; and `createWebSessionAuthenticatedPrincipal` validates and propagates it into the internal principal. The raw cookie secret is not propagated. Bearer principals do not receive this field, and the database-assertion issuer must reject principals without it. The database verifier must also compare this digest with `web_sessions.session_id_hash` and reject revoked, expired, or otherwise inactive sessions, closing the race where a session is revoked after HTTP middleware authentication but before the finance transaction. The API-side issuer now exists in `src/security/platform-finance-mfa-assertion.ts` and is wired through the finance router and app factory. It produces a short-lived HMAC-SHA-256 envelope bound to the trusted principal, session digest, exact finance permission, operation/resource scope, transaction ID and backend PID. Migration 053 adds a database verifier, a protected signing-key table, a transaction-local JTI use table, and assertion-gated wrappers around all ten data-bearing/mutating finance functions. The verifier also locks and checks the active external-identity lifecycle, user session generation, web-session row, and active account status. The signing-key table is intentionally empty in the migration; no real signing secret has been provisioned. Without an injected API issuer, finance data routes return 503; with an issuer but no matching DB key, PostgreSQL denies the call. These gates keep the feature disabled until controlled secret provisioning and validation. Bind the assertion to this digest, internal user UUID, OIDC issuer and subject, API audience, exact permission, and fresh MFA claims.
7. **Negative and lifecycle tests.** Disposable PostgreSQL tests must cover missing, forged, expired, future-dated, wrong-user, wrong-session, wrong-permission, wrong-audience, malformed, replayed, and concurrently replayed assertions; transaction rollback and retry; attempts to forge GUCs; all twelve functions; and ordinary-app versus finance-login separation. Tests must verify that no finance data is returned and no review/audit mutation occurs on denial.
8. **Secret and rotation lifecycle.** Define how the signing secret reaches the API and verifier without exposing it to the finance LOGIN, how rotation handles overlapping keys and key identifiers, how revocation is performed, and how a lost/invalid secret causes 503/denial rather than a permissive fallback. No live secret provisioning is part of this PR.

Important transaction note: the transaction-local JTI row is not, by itself, durable across rollback. The replay defense combines a signed assertion bound to `pg_current_xact_id()` and backend PID with a unique JTI/operation/resource record in that transaction. On full transaction rollback, the row disappears, but the assertion remains bound to the aborted transaction ID; a retry receives a new transaction ID and the old assertion fails. Duplicate use in a committed transaction and use from a concurrent/different transaction must fail. A caller that deliberately rolls back to a savepoint created before verification can also roll back the JTI insert and retry within the same outer transaction; no database side effect from the rolled-back attempt survives, and the token remains bound to the same operation/resource. The design does not claim durable at-most-once semantics across savepoint rollback; that stronger property would require a separately committed reservation protocol. The API finance transaction path does not create savepoints. Expired JTI rows are retained for 24 hours after assertion expiry and pruned during subsequent finance verification calls.

## Acceptance gate

Before any finance route is enabled in a real environment, verify the authoritative migration ledger and migration ordering; provision the dedicated finance LOGIN using the approved secret path; confirm its group membership and NOBYPASSRLS attributes; provision the same 256-bit signing key into the API secret manager and protected database key table with a documented key ID/rotation window; inject the issuer into the API factory; configure `PLATFORM_FINANCE_DATABASE_URL`; verify the deployed Keycloak realm's actual ACR/AMR/auth_time claims; and pass all disposable PostgreSQL direct-SQL, replay, concurrency, rollback, session-revocation, and full CI tests plus independent security review. Do not grant the finance group role to `infinyx_app`.

The database-MFA change is a separate security gate: no claim of database-enforced fresh MFA is allowed until all twelve entry points enforce the signed assertion contract and the negative/replay tests pass.

Before any upload route is enabled, complete a separately authenticated scanner/verifier service and its database-owned attestation protocol. The existing fail-closed 503 behavior remains mandatory until then.


## Runtime secret injection and rotation

Migration 053 deliberately creates an empty signing-key table. It does not create or insert a key, create a finance LOGIN, or activate a route. The runtime accepts the optional configuration pair only together:

- `PLATFORM_FINANCE_MFA_KEY_ID`: a unique 1–64 character key identifier.
- `PLATFORM_FINANCE_MFA_SIGNING_KEY_BASE64`: canonical base64 for exactly 32 random bytes. This key must be independent from the session, transaction, and rate-limit keys.
- `PLATFORM_FINANCE_DATABASE_URL`: the isolated LOGIN that is a member of `infinyx_platform_finance_api`, is not a member of `infinyx_app`, and has `NOBYPASSRLS`.

The decoded 32-byte value and exact key identifier must be provisioned separately into `platform_finance_mfa_signing_keys(key_id, secret_key)` through a controlled database-secret procedure. The API LOGIN cannot read this table. Do not put key bytes in source control, migration files, logs, SQL traces, or the finance LOGIN's environment. If the configuration pair is absent, the API does not construct an assertion issuer and finance data routes remain 503. If the database key is absent, revoked, outside its validity window, or does not match the API key, database verification fails closed. There is no ordinary application-pool fallback.

For rotation, first add the new key identifier and bytes to the protected database table while retaining the old key. Roll API instances to the new identifier/secret, confirm all old instances have drained, then revoke the old database key. Keep identifiers unique and never reuse a retired key identifier. No key provisioning or live rotation is performed by this PR.
