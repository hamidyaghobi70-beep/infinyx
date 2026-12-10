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

- The dedicated database login isolates privileged SQL from the ordinary app credential; it is not itself proof of fresh MFA. The HTTP API still enforces verified OIDC session assurance and freshness before invoking finance operations. A holder of the dedicated finance login can invoke its granted SQL functions directly. A database-verifiable, short-lived, replay-bound MFA assertion remains a separate requirement before claiming database-independent MFA enforcement.
- The HTTP API requires fresh MFA for all cross-tenant finance reads (`platform.finance.payment.read`, `platform.finance.settlement.read`, and `platform.finance.buyer.payment.read`) as well as payment-review mutations. This is an API-layer control; it does not prevent a holder of the dedicated database login from invoking granted SQL functions directly. A database-verifiable, short-lived, replay-bound MFA assertion remains outstanding.
- No finance login is provisioned by migration 052. Until a separately managed login is configured through `PLATFORM_FINANCE_DATABASE_URL`, platform finance endpoints stay unavailable.
- Product-image and buyer-receipt uploads remain disabled. Migration 051 continues to revoke ordinary-app EXECUTE on the clean-state transition functions. No dedicated scanner/verifier database identity, immutable attestation store, exact-object digest binding, replay-safe completion protocol, or recovery worker is introduced by this change.
- No migration has been executed against a non-disposable database. No live payment, seller settlement, file upload, deployment, merge, or release is authorized by this work.

## Acceptance gate

Before any finance route is enabled in a real environment, verify the migration ledger and migration ordering, provision a dedicated finance LOGIN using the approved secret path, confirm its group membership and NOBYPASSRLS attributes, configure `PLATFORM_FINANCE_DATABASE_URL`, and pass the disposable PostgreSQL direct-SQL negative tests plus the full CI suite. Do not grant the finance group role to `infinyx_app`.

Before any upload route is enabled, complete a separately authenticated scanner/verifier service and its database-owned attestation protocol. The existing fail-closed 503 behavior remains mandatory until then.
