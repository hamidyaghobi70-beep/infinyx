# RINOVYX — Runtime Database Role Verification Protocol

- Document ID: RINOVYX-RUNTIME-DB-ROLE-VERIFY-001
- Revision: R0.1
- Status: DRAFT — READ-ONLY ACCEPTANCE PROTOCOL; NOT FOUNDER-APPROVED
- Source baseline: PR #143 head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`
- Review date: 2026-12-07

## 1. Purpose and execution boundary

This protocol defines how to prove the effective PostgreSQL privileges and RLS posture of the intended RINOVYX Runtime login before any staging database is used. It is a test design only. No database was contacted, no SQL was executed, and no role, grant, credential, migration, or infrastructure was changed.

Execution requires a separately provisioned disposable PostgreSQL instance and explicit Founder authorization. Do not run this protocol against production or persistent staging. No database URL, password, token, certificate, or secret may be pasted into this document or chat.

## 2. Additional source findings

### 2.1 Security audit persistence

- Migration 020 creates `security_audit_events`, enables and FORCEs RLS, and applies a policy comparing `tenant_id` to `NULLIF(current_setting('app.tenant_id', true), '')` using `IS NOT DISTINCT FROM` for both USING and WITH CHECK.
- Migration 020 installs an append-only trigger rejecting UPDATE and DELETE.
- `PostgresSecurityAuditSink` inserts into `security_audit_events`. Tenant-scoped events are inserted through the existing tenant transaction. Global events use a separate transaction and set transaction-local `app.tenant_id` to an empty string.
- Therefore the API Runtime identity needs INSERT on `security_audit_events`. No SELECT caller was established in the inspected sink. Keep SELECT denied to Runtime unless an independently reviewed audit-read endpoint requires it. The append-only trigger is defense-in-depth, not a replacement for denying UPDATE/DELETE.

### 2.2 Membership authorization and directory context

- Migration 001 enables and FORCEs RLS on `tenants` and `tenant_memberships`, with tenant-context policies.
- Migration 027 adds SELECT-only user-directory policies driven by `app.user_id`. These policies do not remove the existing tenant policies.
- `withTenantTransaction` sets transaction-local `app.tenant_id`, then selects an active membership using tenant ID and internal user ID with `FOR SHARE`.
- The exact database role and transaction path used by any separate directory/bootstrap operation must be confirmed before defining the final platform-table grants. Do not infer that the financial API table matrix alone covers all authentication and tenant-bootstrap queries.

### 2.3 Application permission model is not a database grant model

The code implements a default-deny role-to-permission mapping for owner, admin, manager, editor and viewer. This is application authorization. It does not prove PostgreSQL least privilege. The database Runtime role must independently be unable to bypass RLS or mutate schema/security controls.

## 3. Intended role separation

| Identity | Responsibility | Prohibited capability |
|---|---|---|
| Runtime API | Serve authenticated API requests and tenant-scoped persistence | No schema DDL, role management, ownership, BYPASSRLS, superuser or migration execution |
| Migrator | Apply reviewed schema migrations during an explicitly authorized deployment window | Must not be present in the application Runtime environment |
| Test Admin | Create disposable test databases/roles and apply migrations in isolated CI/test environments | Must not be used by application Runtime |
| Test Runtime | Exercise application paths with restricted grants in CI | No elevated membership or inherited admin rights |
| Optional worker | Only a separately identified background job, if source and operational ownership are established | No blanket financial write access; grants limited to its verified SQL callers |

A separate role is a design target, not a statement that these identities currently exist.

## 4. Catalog evidence collection

Run read-only queries as a database administrator on the disposable target, and separately connect as the exact Runtime login. Store sanitized outputs in a restricted audit artifact; redact usernames if operationally sensitive, but retain role attributes and membership relationships.

### 4.1 Role attributes

Inspect `pg_roles` for Runtime, Migrator, Test Admin and Test Runtime:
- `rolsuper`, `rolbypassrls`, `rolcreaterole`, `rolcreatedb`, `rolinherit`, `rolcanlogin`, `rolreplication`.
- Runtime must have `rolsuper=false`, `rolbypassrls=false`, `rolcreaterole=false`, `rolcreatedb=false`, and `rolreplication=false`.

### 4.2 Membership and escalation

Inspect `pg_auth_members` and effective role membership:
- Runtime must not be a member, directly or transitively, of owner, Migrator, Test Admin, or any role with elevated attributes or schema ownership.
- Confirm Runtime cannot `SET ROLE` to any privileged identity.
- Check PUBLIC and inherited privileges, not only direct grants.

### 4.3 Ownership and RLS catalog

For every scoped table, inspect `pg_class`, `pg_namespace`, `pg_policies`:
- Owner; `relrowsecurity`; `relforcerowsecurity`; policy command, roles, USING and WITH CHECK expressions.
- Runtime must not own protected tables, schemas, policies or triggers.
- Verify ENABLE + FORCE RLS on: `tenants`, `tenant_memberships`, all financial tables from migrations 030–034, and `security_audit_events`.
- Verify the expected tenant-context policies remain present after all migrations.

### 4.4 Effective privileges

Inspect `information_schema.table_privileges`, `column_privileges`, `role_table_grants`, `aclexplode`, `has_table_privilege`, and `has_column_privilege`:
- Evaluate privileges as Runtime, including inherited and PUBLIC privileges.
- Runtime must not have CREATE on application schemas, TRUNCATE, REFERENCES, TRIGGER, ownership, or mutation rights not required by verified callers.
- Where supported, prefer column-level UPDATE grants for lifecycle fields over table-wide UPDATE.
- Deny UPDATE/DELETE on `security_audit_events`, `rinovyx_financial_ledger`, `rinovyx_daily_settlement_items`, `rinovyx_daily_settlement_adjustment_allocations`, and `rinovyx_store_commission_rate_rules`.
- Deny DELETE on other financial history tables unless a separately reviewed business requirement proves otherwise.
- Runtime needs INSERT on `security_audit_events`; SELECT is not established by the inspected API sink.

### 4.5 Functions and default privileges

Inspect `pg_proc`, `pg_namespace`, `pg_default_acl`:
- Enumerate SECURITY DEFINER functions, owner, EXECUTE grants, configuration/search_path and all called objects.
- Review PUBLIC EXECUTE and inherited EXECUTE grants.
- Runtime must not CREATE/REPLACE functions, triggers, policies or schemas.
- Confirm default privileges cannot silently grant future table or function access to Runtime or PUBLIC.
- Review any SECURITY DEFINER function for fixed safe search_path and qualified object references.

## 5. Runtime positive/negative test suite

Execute using the exact Runtime connection identity, not a test role with merely similar attributes.

1. **Connection identity:** assert current_user/session_user and role attributes match the approved Runtime identity.
2. **Tenant context:** with no `app.tenant_id`, tenant-scoped reads return no cross-tenant rows and writes are rejected. With tenant A context, tenant B rows are invisible and writes tagged tenant B fail.
3. **Financial DML:** positive route tests cover only the operations in the reconciled caller inventory; negative direct SQL tests prove no extra mutation rights.
4. **Audit:** tenant-scoped and global audit INSERT paths succeed under their intended contexts; SELECT/UPDATE/DELETE are denied to Runtime; append-only trigger remains active.
5. **Rate history:** Runtime can SELECT/INSERT only; UPDATE/DELETE fail at the database boundary.
6. **Ledger and allocations:** INSERT where required; SELECT/UPDATE/DELETE denied unless a documented route is added and reviewed.
7. **DDL and escalation:** CREATE/ALTER/DROP schema objects, alter policy/trigger, change ownership, create role, grant role, and SET ROLE to privileged identities all fail.
8. **Function boundary:** unapproved SECURITY DEFINER invocation and unsafe function execution are denied.
9. **Pool behavior:** after a denied statement, the application transaction rolls back and the connection remains healthy; a failed rollback destroys the client rather than returning it to the pool.
10. **Regression:** run tenant isolation and full financial PostgreSQL integration tests with this exact role and record test IDs, database version, migration version and role identity.

## 6. Acceptance criteria

All criteria are mandatory:
- Runtime role attributes and memberships satisfy section 4.1–4.2.
- Every protected table has expected ownership and RLS flags/policies.
- Effective privileges match the reconciled table matrix, including PUBLIC/inherited grants.
- Runtime cannot alter schema/security objects or escalate.
- Audit INSERT works without exposing audit history read or mutation rights.
- Cross-tenant and missing-context negative tests pass for every RLS-protected table.
- Positive route tests pass without broadening privileges beyond observed callers.
- No unresolved external worker or reminder-log caller is silently granted access.
- The exact Runtime identity used in staging is the identity tested.

Any missing catalog row, unverified role membership, unexplained grant, RLS bypass, failed negative test, or reliance on a test-only identity results in HOLD.

## 7. Execution and approval gates

1. Review this protocol and the Financial RLS/DML Grant Reconciliation together.
2. Founder separately authorizes creation/use of a disposable PostgreSQL test environment and execution of the catalog/test protocol.
3. Prepare proposed SQL grants only after the caller inventory and catalog results are reconciled.
4. Independently review the proposed grants and test evidence.
5. Founder separately authorizes any staging role provisioning or credential changes.
6. Staging migrations, deploy, release and financial operations remain separately gated; this protocol grants none of those permissions.

**Disposition: HOLD — SOURCE REQUIREMENTS DEFINED; ACTUAL DATABASE ROLE AND EFFECTIVE PRIVILEGES NOT VERIFIED.**

No role provisioning, GRANT/REVOKE, database query, migration execution, credential change, infrastructure provisioning, deployment, merge, release, provider activation or financial operation is authorized by this document.
