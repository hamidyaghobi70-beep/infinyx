# RINOVYX — Database Runtime Least-Privilege Review

- Document ID: RINOVYX-DB-SEC-001
- Revision: R0.1
- Status: READ-ONLY AUDIT FINDINGS — REMEDIATION REQUIRED
- Evidence baseline: repository review at a822257c4fd3bc3f119e199c0e299d393fc8fa1c
- No database role or grant was changed by this review.

## 1. Executive finding

The repository distinguishes migration and application roles in intent, but the reviewed CI ordering creates a material verification gap: migrations execute before the session test role is created. Conditional grants for the application role in migration 015 can therefore be skipped when that role does not yet exist. This does not prove a live environment is misconfigured; it proves the current CI sequence does not establish that the intended runtime role has all required grants.

The actual staging runtime role has not been provisioned or verified.

## 2. Observed access surfaces

The reviewed application paths require, at minimum, consideration of:
- web session CRUD;
- user account and external identity reads;
- account and identity revocation outbox reads;
- OIDC login transaction INSERT, consume UPDATE/RETURNING and expired-row DELETE;
- API rate-limit counter SELECT/INSERT/UPDATE/DELETE;
- tenant-scoped business tables under RLS and transaction-local tenant context.

The review did not establish a complete least-privilege grant matrix for every query and every runtime role.

## 3. Role separation target

### Migration role
DDL and migration ownership only. Not used by normal application requests.

### Application runtime role
Only the table, sequence and function privileges required for authenticated request handling. No schema ownership, DDL, broad administrative privileges, superuser or RLS bypass.

### Revocation worker role
Only the ability to claim eligible revocation events and invoke narrowly defined completion operations. It must not receive unrestricted direct update/delete rights over outbox state or unrelated user/session tables.

### CI test roles
Explicitly created before grant verification, with tests that mirror production privilege boundaries. Admin credentials must not be used by tests that claim to prove runtime-role security.

## 4. Required remediation

1. Make CI create roles before migrations/grants that depend on their existence, or add a deterministic post-migration grant/verification phase.
2. Add an explicit grant matrix for every runtime query path.
3. Verify global infrastructure tables separately from tenant RLS tables.
4. Verify sequence privileges and SECURITY DEFINER function EXECUTE permissions.
5. Revoke unnecessary PUBLIC privileges.
6. Verify the application role cannot complete revocation outbox events directly.
7. Test rate limiting and OIDC transaction lifecycle using the restricted runtime role.
8. Test tenant RLS with non-superuser, non-BYPASSRLS roles and cross-tenant negative cases.
9. Add a CI assertion that fails if required roles/grants are absent or excessive.

## 5. Acceptance tests

- Runtime can perform only required web session operations.
- Runtime can perform OIDC transaction create/consume/purge operations and no unrelated table access.
- Runtime can use rate-limit storage without admin privileges.
- Runtime cannot create/alter/drop schema objects.
- Runtime cannot bypass RLS or access another tenant's rows.
- Worker can process only designated revocation events.
- Migration role is not used by application runtime.
- CI verifies grants after migrations and role creation in a deterministic order.

## 6. Status

Finding remains open until a real restricted-role test suite passes against the exact migration set and the staging role is independently inspected. No production or staging credentials were accessed or changed.
