# RINOVYX Runtime OIDC and Session ACL — Migration 201

## Scope

Migration 201 repairs the missing PostgreSQL privileges used by the existing OIDC login-transaction and durable web-session stores after migration 191 removes broad direct grants from the `rinovyx_runtime` login.

All grants are made to `infinyx_app`, the NOLOGIN application privilege group. The restricted `rinovyx_runtime` login inherits those privileges. It receives no direct table grants from this migration.

## Exact privilege boundary

| Object | Runtime effective privilege | Reason |
|---|---|---|
| `web_sessions` | SELECT, INSERT, UPDATE | Create, validate, refresh, touch, upgrade assurance, and revoke sessions |
| `web_login_transactions` | SELECT, INSERT, UPDATE, DELETE | Create, atomically consume with RETURNING, and purge expired OIDC state |
| `user_account_security` | SELECT | Confirm account is active |
| `user_external_identities` | SELECT | Match the external identity to the session |
| `user_external_identity_lifecycle` | SELECT | Confirm lifecycle status and version |
| `user_account_session_revocation_outbox` | SELECT | Fail closed while account-wide revocation is pending |
| `identity_session_revocation_outbox` | SELECT | Fail closed while identity revocation is pending |
| `user_session_security_generation_matches(uuid, integer)` | EXECUTE | Validate the user's session-security generation |
| `lock_active_external_identity_lifecycle(uuid, text, text)` | EXECUTE | Serialize session creation against identity lifecycle changes |

The runtime is deliberately not granted DELETE/TRUNCATE on `web_sessions`, direct writes to identity/account-security/outbox tables, or column-level UPDATE on the outbox retry fields. Migration 015 had left column-level `attempts` and `last_error_code` UPDATE grants on both outbox tables; migration 201 explicitly revokes those as well because a table-level REVOKE does not clear column ACLs. The runtime retains the two existing SECURITY DEFINER revocation-completion functions from migration 015; they revoke the user's sessions before marking a pending outbox item complete. The internal `lock_user_session_security` helper remains unavailable to the runtime.

Migration preflight rejects a missing or privileged runtime login, a missing NOLOGIN app group, missing schema/functions, or a runtime role that does not inherit the app group. A post-grant assertion checks effective runtime privileges, including the absence of DELETE on `web_sessions`.

## Verification

- CI provisions the same restricted `rinovyx_runtime` login used by the application, not a separately hand-granted session-test identity.
- PostgreSQL session integration tests perform session creation and refresh through that runtime connection.
- OIDC integration tests create, consume once, and purge login transactions through that runtime connection.
- A separate static migration test checks the intended privilege boundary and forward-only rollback behavior.

## Residual security consideration

The auth metadata tables listed above currently do not have row-level security enabled in the inspected staging schema. The application role therefore has table-level SELECT access to those records, while application queries constrain reads to the relevant user/identity. This is a deliberate read-only server-side privilege boundary, not per-user database isolation. A stronger database-enforced per-user boundary would require a separately designed and audited access layer; it must not be improvised by granting broader privileges.

## Release gate

This change is proposed only. It has not been applied to Neon, merged, or deployed. CI must pass on the exact head, the SQL and runtime behavior require security review, and the independent DeepSeek audit remains outstanding before acceptance or staging application.
