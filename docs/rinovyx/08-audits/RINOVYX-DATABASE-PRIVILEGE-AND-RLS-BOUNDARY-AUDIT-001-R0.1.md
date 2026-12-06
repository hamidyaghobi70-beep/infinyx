# RINOVYX — Database Privilege and RLS Boundary Audit

- Document ID: RINOVYX-DB-PRIV-RLS-AUDIT-001
- Revision: R0.1
- Status: DRAFT — READ-ONLY AUDIT; NOT FOUNDER-APPROVED
- Exact code baseline: PR #143 head a822257c4fd3bc3f119e199c0e299d393fc8fa1c
- Review date: 2026-12-07

## 1. Scope and limits

Read-only inspection of tenant RLS setup, selected financial migration definitions, CI role provisioning and application pool configuration. This is not a complete ACL inventory of every migration/table/function and does not prove the privileges of a future staging database. No database was connected to and no SQL was executed.

## 2. Evidence

- migrations/001_initial_tenant_schema.cjs, blob 9eec3188f68dbd51b53e68b04869d28794c1d1fd: tenants and tenant_memberships enable and FORCE RLS and define tenant-scoped policies.
- migrations/030_rinovyx_daily_settlement_ledger.cjs, blob 44308f4e7ae5986e646d6c09b9233ad7be89fcb1: seven financial tables are created; RLS is enabled and forced via a loop; tenant policies compare tenant_id with current_setting('app.tenant_id', true); an append-only ledger mutation function/trigger is defined.
- migrations/031_rinovyx_settlement_idempotency_guards.cjs, blob 4718a39146e694f5e4561a8b0314c88a61824d25: adds payment idempotency and active-suspension uniqueness protections. The reviewed migration does not define a separate runtime-role GRANT/REVOKE policy.
- migrations/034_rinovyx_store_commission_rate_rules.cjs, blob 5ce48e223e165190051f535678e74771b7bb121c: rate rules enable and FORCE RLS and define tenant policy. The migration does not establish an immutable-history trigger or a complete runtime-role ACL.
- .github/workflows/ci.yml, blob d175c331ddced3b4707b98eaee04c49edfff5516: CI DATABASE_URL uses PostgreSQL postgres; a separate test role is created as NOSUPERUSER/NOBYPASSRLS/NOCREATEDB/NOCREATEROLE and receives explicit test grants.
- src/persistence/postgres-pool-config.ts, blob d0d5664d80a012c4f5feb49f62ef9d7365dfac82: application pool reads DATABASE_URL; no role-identity assertion or separate migration URL is enforced in this module.

## 3. Findings

### PRIV-01 — RLS is not a substitute for role privilege minimization

The tenant and financial tables inspected use ENABLE + FORCE ROW LEVEL SECURITY. This is positive defense-in-depth for ordinary table owners, but PostgreSQL superusers and roles with BYPASSRLS bypass row security. FORCE RLS does not constrain those roles. The CI migration identity is postgres, so the CI migration step is not evidence that RLS protects a privileged migration identity.

Disposition: confirmed architectural boundary; do not describe FORCE RLS as protection against superuser/BYPASSRLS.

### PRIV-02 — CI test role proves only the test role's posture

CI creates a restricted test role and grants it selected table privileges. This demonstrates that a restricted role can be exercised in integration tests. It does not prove that the actual application runtime or future staging role has the same attributes, memberships, ownership or effective privileges.

Disposition: evidence gap.

### PRIV-03 — Runtime table ACL and ownership inventory is absent from reviewed evidence

The inspected migration definitions create tables/policies but do not provide a comprehensive GRANT/REVOKE and ownership contract for a dedicated runtime role. The application pool reads DATABASE_URL without verifying the connected role identity or its effective privileges.

A missing GRANT in these selected files does not prove runtime access is impossible; privileges may be inherited from ownership, database defaults, schema defaults, PUBLIC or bootstrap configuration. Actual effective ACLs must be queried on a disposable database.

Disposition: high-priority configuration/evidence gap; no deployed exploit is established.

### PRIV-04 — PUBLIC and function execution boundaries are unverified

The reviewed source does not provide a complete audit of default PUBLIC privileges, function EXECUTE grants, SECURITY DEFINER functions, search_path hardening, role memberships or default privileges. The ledger trigger function is present, but its effective owner, execution grants and security mode must be checked from PostgreSQL catalogs.

Disposition: unverified; do not assume either safe or vulnerable until catalog evidence is collected.

### PRIV-05 — Tenant policy depends on trusted transaction context

Financial tenant policies compare tenant_id with current_setting('app.tenant_id', true). This relies on the application setting tenant context correctly within the transaction and on untrusted callers being unable to obtain an unrestricted database credential or bypass the transaction boundary. RLS tests cover cross-tenant behavior under a restricted test role, but production role identity and connection-context handling must be verified together.

Disposition: runtime boundary acceptance remains open.

## 4. Required catalog evidence

On a disposable PostgreSQL database after applying the exact migrations, capture:
- pg_roles: role attributes, memberships and inheritance.
- pg_auth_members: direct and transitive membership graph.
- pg_class, pg_namespace and pg_tables: table owners and RLS flags.
- pg_policies: policy commands, USING and WITH CHECK expressions.
- information_schema table, column and routine privileges.
- pg_proc: function owners, EXECUTE grants, SECURITY DEFINER flag and configured search_path.
- pg_default_acl: default privileges for each object-creating role.
- aclexplode over database, schema, table, sequence and function ACLs, including PUBLIC grants.
- Effective privilege checks using has_table_privilege, has_schema_privilege and has_function_privilege for runtime and migrator roles.
- Ownership checks for financial tables, sequences, views, functions and schemas.

Catalog output must be captured as test artifacts without passwords or connection strings.

## 5. Required negative tests

Using the intended runtime role, assert:
1. It is not superuser and has no BYPASSRLS, CREATEDB or CREATEROLE.
2. It does not own tenant/financial tables and is not a member of any owner/migrator role.
3. It cannot create, alter or drop schema objects or alter RLS policies.
4. It cannot disable triggers or change the ledger mutation trigger/function.
5. It cannot update/delete append-only ledger or commission-rate history.
6. It cannot read or mutate another tenant's rows, including attempts to set a different app.tenant_id outside the authorized transaction boundary.
7. It cannot execute unapproved SECURITY DEFINER functions or resolve attacker-controlled objects through an unsafe search_path.
8. PUBLIC has no unintended table DML or privileged function EXECUTE grants.
9. Default privileges for future migration-created objects do not grant excess access to runtime or PUBLIC.
10. A session with missing tenant context sees no tenant data and cannot insert tenant-owned rows.

Using the migration role, assert it is non-superuser and non-BYPASSRLS, has only required DDL authority for the isolated target database, and is not available to the runtime process. If object ownership is required, it must not be inherited by runtime.

## 6. Recommended least-privilege contract

- Bootstrap/admin: disposable database/role creation in CI only; never a runtime credential.
- Migrator: separate secret, manual invocation, schema ownership limited to target database; no superuser/BYPASSRLS.
- Runtime: no schema DDL, no table ownership, no migration membership; explicit per-table/sequence/function privileges only.
- Test runtime: restricted role with explicit test-only grants; not proof of staging configuration.
- PUBLIC: revoke unnecessary schema CREATE and table/function privileges; explicitly grant only intended function execution.
- Use separate default privileges for migrator-created objects, then verify effective runtime grants.
- Keep RLS enabled and forced where designed, but never rely on RLS to constrain privileged identities.

## 7. Disposition

Confirmed: selected tenant/financial tables have ENABLE + FORCE RLS; CI migrations run as postgres; the reviewed application pool does not assert a separate runtime identity; selected migrations do not define a complete role/ACL contract.

Not established: actual effective grants, owner graph, PUBLIC privileges, SECURITY DEFINER exposure, or staging role posture. These require catalog inspection and negative tests against disposable PostgreSQL.

**Status: HOLD — RLS AND PRIVILEGE BOUNDARY DESIGN RECORDED; CATALOG AND ROLE-BASED EXECUTION EVIDENCE MISSING.**

No source changes, migrations, role creation, credentials, database provisioning, staging operation, merge, release, provider activation or financial operation is authorized.