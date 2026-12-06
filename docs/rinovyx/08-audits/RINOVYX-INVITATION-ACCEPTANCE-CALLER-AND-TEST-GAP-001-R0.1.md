# RINOVYX Invitation Acceptance Caller and Test Gap R0.1

- **ID:** RINOVYX-INVITATION-ACCEPTANCE-GAP-001
- **Revision:** R0.1
- **Date:** 2026-12-07
- **Status:** DRAFT — READ-ONLY SOURCE AUDIT; NOT FOUNDER-APPROVED
- **Baseline:** PR #143 head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`

## 1. Finding

**HOLD — invitation acceptance is not proven to be wired into an authenticated application route, and the restricted PostgreSQL integration role is not tested against the lookup function.**

A source review of `src/persistence/tenant-transaction.ts` finds the helper `withInvitationTenantTransaction`, which calls `lookup_tenant_for_invitation_token($1)` before setting tenant-local context. However, the inspected application entry points `src/api/authenticated-app.ts` and `src/api/rinovyx-authenticated-router.ts` contain no reference to the helper or invitation acceptance. The repository tree contains no dedicated tenant-invitation API router. GitHub code search for `withInvitationTenantTransaction` returned zero indexed results at the time of review. This evidence suggests the helper is currently unreferenced in the inspected application wiring; it is not proof that no external consumer exists.

## 2. Function privilege gap

Migration 003 creates `lookup_tenant_for_invitation_token(bytea)` as SECURITY DEFINER, pins `search_path`, and revokes all privileges from PUBLIC. The inspected migration contains no explicit GRANT EXECUTE to a named Runtime role.

The PostgreSQL RLS integration test creates a temporary role with `NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`. It grants broad DML on tenant tables, including `tenant_invitations`, and grants mutation rights on invitation and membership audit tables so triggers can prove append-only behavior. It does not grant EXECUTE on `lookup_tenant_for_invitation_token(bytea)`, nor does it call `withInvitationTenantTransaction`.

Therefore:
- table DML grants in the test do not establish function EXECUTE rights;
- the integration suite does not prove invitation acceptance works under the restricted role;
- the migration's PUBLIC revoke means the function is not generally executable by a newly created least-privilege role absent an explicit grant or ownership/role membership.

## 3. What is tested

The inspected PostgreSQL RLS suite verifies:
- tenant invitation audit rows resist UPDATE and DELETE even when the temporary test role is deliberately granted those table privileges;
- invitation records are protected by tenant-scoped RLS in the broader suite's role setup;
- tenant bootstrap creates a tenant, initial owner membership and security audit row under forced RLS.

The suite does **not** demonstrate:
- invitation creation/revocation/acceptance lifecycle through a mounted API route;
- successful token lookup under the restricted test role;
- invalid, expired, replayed or cross-tenant invitation-token acceptance;
- atomic membership creation, invitation state transition and invitation audit insertion in a single accepted flow;
- the exact deployed Runtime role's function ACL.

## 4. Required closure

1. Decide whether invitation acceptance is part of the current product/release scope. If not, explicitly keep it unavailable and remove any assumption that the helper is an operationally supported path.
2. If in scope, wire the helper through an authenticated, reviewed route/service and document the exact transaction boundary.
3. Provision a dedicated least-privilege test role before migrations, or apply explicit grants in a controlled fixture, then assert the resulting function ACL.
4. Grant EXECUTE only to the exact intended consumer after reviewing the SECURITY DEFINER function's owner, body, search_path and output disclosure.
5. Add integration tests under that role for valid, invalid, expired, replayed and cross-tenant tokens; verify one-time transition and atomic invitation, membership and audit effects.
6. Add negative tests proving PUBLIC and unrelated roles cannot execute the function.
7. Inspect live `pg_proc.proacl`, owner identity, role memberships and effective `has_function_privilege` results for the deployed Runtime identity before acceptance.

## 5. Decision

**HOLD — NO RUNTIME PRIVILEGE APPROVAL.**

This is a source-level finding against the exact PR #143 baseline. No live database was queried, no code or migration was changed, and no grant, provisioning, migration, deployment or merge was performed.

## 6. Evidence

- `migrations/003_tenant_invitations.cjs`: SECURITY DEFINER lookup function, pinned search_path, PUBLIC revoke.
- `src/persistence/tenant-transaction.ts`: `withInvitationTenantTransaction` helper and function call.
- `src/api/authenticated-app.ts`: inspected application wiring; no invitation helper reference.
- `src/api/rinovyx-authenticated-router.ts`: inspected router composition; no invitation helper reference.
- `test/security/postgres-rls.integration.test.ts`: temporary restricted role grants, audit immutability test, tenant bootstrap test; no invitation acceptance call.
- `test/security/tenant-authorization.integration.test.ts`: tenant authorization unit/integration coverage; no invitation acceptance flow.
