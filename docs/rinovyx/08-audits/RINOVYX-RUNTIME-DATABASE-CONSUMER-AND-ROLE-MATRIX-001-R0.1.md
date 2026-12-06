# RINOVYX — Runtime Database Consumer and Role Matrix

- Document ID: RINOVYX-RUNTIME-DB-CONSUMER-MATRIX-001
- Revision: R0.2
- Status: DRAFT — READ-ONLY SOURCE INVENTORY; NOT FOUNDER-APPROVED
- Source baseline: PR #143 head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`
- Review date: 2026-12-07

## 1. Purpose and limits

This inventory expands the financial-table review to the shared PostgreSQL pool's other in-repository consumers: tenant creation and membership governance, workspace directory, security audit, OIDC login transactions, web sessions, and API rate limiting.

It records SQL operations visible in the inspected source. It does not assert that the deployed Runtime login has these privileges. No PostgreSQL instance was contacted; no catalog, role, grant or credential was inspected; no SQL was executed; no migration or application code was changed.

The current composition passes one caller-owned PostgreSQL Pool to the authenticated API, the tenant router, the web session store, OIDC login transaction store, rate-limit store and domain routers. The inspected source does not establish separate database identities or pools for these consumers.

## 2. Consolidated Runtime consumer matrix

| Object | Source consumer | Observed operations | Provisional minimum for the current shared Runtime identity | Security boundary / unresolved item |
|---|---|---|---|---|
| `tenants` | tenant creation, tenant profile, workspace directory | INSERT, SELECT | INSERT, SELECT | FORCE RLS; bootstrap sets transaction-local tenant and verified user context. Workspace directory uses separate user-directory SELECT policy. No need for API UPDATE/DELETE was found in inspected tenant routes. |
| `tenant_memberships` | bootstrap, membership authorization, member list/status, workspace directory | SELECT, INSERT, UPDATE | SELECT, INSERT, UPDATE | FORCE RLS; lifecycle update requires same-transaction audit event. Workspace listing needs cross-tenant, user-scoped SELECT policy. No DELETE caller found. |
| `tenant_membership_audit_events` | membership status route | INSERT | INSERT | RLS tenant scope; immutable trigger and deferred lifecycle-audit requirement. No API read caller found. |
| `security_audit_events` | PostgresSecurityAuditSink and tenant bootstrap | INSERT | INSERT | FORCE RLS; tenant/global context handled separately; append-only trigger. No API SELECT/UPDATE/DELETE caller found. |
| `api_rate_limit_counters` | PostgresRateLimitStore | INSERT/UPSERT, SELECT, UPDATE, DELETE | SELECT, INSERT, UPDATE, DELETE | Migration 022 defines no RLS policy. Keys are HMAC digests, but table is shared/global. Delete is used by cleanup/reset methods. Consider a dedicated rate-limit store identity or isolated schema in a later design; current code shares the Pool. |
| `web_login_transactions` | PostgresOidcLoginTransactionStore | INSERT, UPDATE, DELETE | INSERT, UPDATE, DELETE | Migration 007 has no RLS. State/browser binding are stored as hashes and payload encrypted. DELETE is used for expired/consumed cleanup. No separate OIDC database identity is wired. |
| `web_sessions` | PostgresWebSessionStore | INSERT, SELECT, UPDATE | INSERT, SELECT, UPDATE | Migration 006 has no RLS. Contains hashed session identifiers and encrypted token bundle. Session lifecycle, refresh reservation and revocation writes are security-critical. No API DELETE caller found. |
| `user_account_security` | web session eligibility checks | SELECT | SELECT | Session code reads active state; mutations are not made by the inspected web session store. |
| `user_external_identities` | web session eligibility checks | SELECT | SELECT | Session code verifies user/issuer/subject linkage. |
| `user_external_identity_lifecycle` | web session eligibility checks | SELECT | SELECT | Lifecycle events are append-only; session store only reads active status. |
| `user_account_session_revocation_outbox` | web session eligibility checks | SELECT | SELECT | Session store checks pending revocation. No in-repository worker completion caller was established in the inspected source. |
| `identity_session_revocation_outbox` | web session eligibility checks | SELECT | SELECT | Session store checks pending revocation. No in-repository worker completion caller was established in the inspected source. |
| `identity_security_transactions`, `identity_step_up_grants` | no direct SQL consumer identified in the inspected runtime files | No operation established | No grant recommendation | Migration-owned identity workflow data; caller and route ownership must be traced before granting. |
| `identity_security_audit_events` | no direct SQL consumer identified in the inspected runtime files | No operation established | No grant recommendation | Immutable security history; no direct reader/writer in inspected API/session stores. |
| `user_account_security_events` | trigger functions in migrations 012–014 | Trigger-owned INSERT | No direct application DML grant recommendation | SECURITY DEFINER trigger functions write events. Runtime should not receive direct UPDATE/DELETE. Confirm trigger function ownership and execution boundary via catalog. |
| `user_external_identity_lifecycle_events` | trigger functions in migration 008 | Trigger-owned INSERT | No direct application DML grant recommendation | SECURITY DEFINER trigger functions write immutable lifecycle history. |
| `user_account_recovery_transactions`, `user_account_recovery_audit_events` | no direct runtime consumer identified in inspected files | No operation established | No grant recommendation | Recovery workflow exists in schema; route/worker caller not established in this source pass. |
| `tenant_invitations`, `tenant_invitation_audit_events`, `tenant_invitation_delivery_outbox` | invitation schema and helper/function | Helper resolves tenant by token; no route caller established | No table grant until caller is identified; if helper is used, narrowly grant EXECUTE on lookup function | Invitation/outbox tables have RLS. Migration 003 defines SECURITY DEFINER lookup function with fixed search_path and revokes PUBLIC EXECUTE. No delivery worker found in inspected tree. |
| `rinovyx_settlement_reminder_log` | no in-repository worker/job caller identified | No operation established | No API grant recommendation | External scheduler/worker ownership remains unknown. |
| Financial tables 030–034 | domain routers | See Financial RLS/DML Reconciliation R0.1 | As in that matrix | Actual Runtime grants and catalog posture remain unverified. |

The matrix is source-derived. A provisional minimum is not a GRANT statement and must be reconciled with actual role identity, trigger/function behavior, schema ownership, inherited grants and deployment topology.

## 3. Important migration and implementation findings

### 3.1 Tenant bootstrap is a distinct write path

The `POST /tenant` handler uses the shared Pool directly. In one transaction it sets transaction-local `app.user_id` and `app.tenant_id`, inserts the tenant, inserts the first owner membership, inserts a privileged-action event in `security_audit_events`, then commits. Failure rolls back; a client with uncertain rollback is discarded.

Migration 028 splits tenant RLS into command-specific policies. Tenant INSERT requires both tenant ID equality and a UUID-shaped `app.user_id`. Membership INSERT is constrained by the existing tenant policy. This is the onboarding path that creates the first membership; it does not use the ordinary existing-membership authorization helper.

### 3.2 Workspace directory is read-only but crosses tenant context

`listActiveUserWorkspaces` starts `BEGIN READ ONLY`, sets transaction-local `app.user_id`, then joins `tenant_memberships` to `tenants` for active memberships belonging to the verified internal user. Migration 027 adds SELECT-only user-directory policies while retaining the original tenant policies. The actual policy composition must be tested on PostgreSQL using the intended Runtime role; source inspection alone cannot prove that the effective policy set returns exactly the intended rows.

### 3.3 Security audit and membership audit are separate stores

`security_audit_events` is written by the generic audit sink and directly by tenant bootstrap. Tenant-scoped events require a matching tenant transaction; global events use an empty transaction-local tenant setting. Migration 020 applies FORCE RLS and append-only protection.

`tenant_membership_audit_events` is written directly by the membership status route. Migration 002 applies FORCE RLS and requires a matching successful audit row for a membership status transition in the same transaction. Migration 021 adds further governance retention protections. The API has no observed audit-history SELECT route in the inspected tenant router.

### 3.4 API rate limiting is a global table without RLS

Migration 022 creates `api_rate_limit_counters` without RLS. The store uses all four DML categories: insert/upsert, select, update and delete. Expired-row cleanup is performed in bounded batches during increment; reset methods delete a key or all counters. This is not tenant financial data, but it is a global operational table and should be explicitly included in the Runtime ACL and negative tests.

### 3.5 Session and OIDC stores share the same Pool

The web session store uses `web_sessions` and reads account status, external identity lifecycle and pending revocation outboxes. It inserts sessions, reads active sessions, and updates session activity, refresh reservations, token bundles and revocation state.

The OIDC login transaction store inserts, consumes via UPDATE ... RETURNING, and deletes expired/old consumed transactions from `web_login_transactions`.

Migrations 006 and 007 do not define RLS policies for these tables. This means isolation relies on strict application predicates, opaque hashes/encryption, narrowly scoped database grants and the security of the Runtime identity. Cross-user/session isolation tests and catalog proof are required.

### 3.6 Conditional grants in migration 015 are not proof of Runtime setup

Migration 015 conditionally grants specific column updates and function EXECUTE privileges to a role named `infinyx_app`, but only if that role exists at migration execution time. The inspected application pool configuration reads `DATABASE_URL`; it does not prove that the connection authenticates as `infinyx_app`. The staging runbook and actual Runtime identity must be reconciled. Do not assume the conditional block ran or that its target is the real application login.

The two completion functions are SECURITY DEFINER with `search_path = pg_catalog, public`; PUBLIC EXECUTE is revoked. Their owner, effective grants and operational caller still require catalog verification. Do not grant the Runtime broad outbox UPDATE rights as a shortcut.

### 3.7 Invitation and recovery features require caller ownership mapping

Migration 003 creates invitation and delivery-outbox tables plus a SECURITY DEFINER token lookup function with fixed search_path and PUBLIC EXECUTE revoked. The source contains a helper that invokes this lookup and establishes tenant context from the token hash, but no mounted route or worker caller was established in this pass. Invitation delivery outbox must remain ungranted until an actual worker and its SQL are identified.

Recovery and identity workflow tables similarly require a complete route/worker trace before any Runtime DML grant is proposed.

## 4. Architecture implication

The current code composition has one Pool shared by the API's business and identity/session consumers. Therefore a single Runtime login, if used, must satisfy the union of all operations in section 2. That union is materially broader than the financial API matrix.

Preferred future direction for least privilege:
- Keep a narrowly scoped API/domain connection for tenant and business operations.
- Evaluate a separate identity/session persistence identity for OIDC transactions and web sessions.
- Evaluate a separate rate-limit persistence identity or schema boundary.
- Keep Migrator and Test Admin credentials out of all application processes.
- Introduce a worker identity only after an in-repository or operational worker and its exact queries are identified.

This is an architecture recommendation only. It requires code/configuration design and separate Founder authorization before implementation. It must not be represented as an existing separation.

## 5. Required evidence and tests

1. Confirm the actual Runtime login and whether all stores use it; inspect pool construction and deployment environment without exposing secrets.
2. Capture `pg_roles`, `pg_auth_members`, object ownership, `pg_class` RLS flags, `pg_policies`, table/column ACLs, PUBLIC privileges, default privileges and function EXECUTE grants.
3. Verify whether role `infinyx_app` existed when Migration 015 ran and whether the actual Runtime login inherits it.
4. Test tenant bootstrap under Runtime: tenant INSERT succeeds only with matching tenant/user context; membership and security audit writes commit atomically; cross-tenant bootstrap fails.
5. Test workspace directory under Runtime: only active memberships for the verified user are returned; no cross-user disclosure; no write is possible in its READ ONLY transaction.
6. Test membership lifecycle under Runtime: membership status update plus audit event succeeds atomically; update without matching audit row fails; audit history UPDATE/DELETE fails.
7. Test session/OIDC operations under Runtime with separate users and sessions; ensure one user's opaque identifiers cannot read or mutate another user's records.
8. Test rate-limit increment, read, decrement, cleanup and reset under Runtime; verify no unrelated schema privileges are implied.
9. Verify SECURITY DEFINER functions: exact owner, fixed search_path, qualified object references, PUBLIC revoked, intended EXECUTE grantees only.
10. Trace invitation, recovery, outbox and reminder-log callers. Until proven, do not grant access to their tables or completion functions.
11. Repeat positive and negative tests using the exact intended Runtime login, not a test role that merely resembles it.

## 6. Test evidence reconciliation (R0.2)

The inspected application has a single shared Pool composition and therefore a broad combined persistence surface. Financial DML alone is not a complete Runtime privilege specification.

**HOLD — SOURCE CONSUMERS EXPANDED; ACTUAL ROLE IDENTITY, EFFECTIVE ACLs, FUNCTION OWNERSHIP/EXECUTE, AND DATABASE TEST EVIDENCE NOT VERIFIED.**

No database query, GRANT/REVOKE, role provisioning, credential change, migration execution, infrastructure provisioning, staging deployment, merge, release, provider activation or financial operation is authorized by this document.


### 6.1 PostgreSQL RLS integration role

The inspected `test/security/postgres-rls.integration.test.ts` creates a fresh role per test run with `LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`, grants schema usage and selected table privileges, then constructs the application pool using that role's credentials. The test explicitly verifies `rolsuper=false` and `rolbypassrls=false`.

This is meaningful evidence that RLS and multiple tenant workflows work under a restricted, non-bypass role. It is not evidence that the deployed Runtime role has the same identity, grants, memberships or ownership posture.

The test role receives broad DML on `tenants`, `tenant_memberships`, `tenant_invitations` and several application tables. It is deliberately granted SELECT/INSERT/UPDATE/DELETE on `tenant_membership_audit_events` and `tenant_invitation_audit_events` so the test can prove that database triggers reject tampering. Those deliberately broad test-only grants must not be copied into production Runtime grants.

### 6.2 Covered workflows confirmed in test source

- Cross-tenant read/write isolation and active-membership enforcement are tested under the restricted PostgreSQL role.
- Workspace directory is tested under real PostgreSQL RLS for two different users and multiple workspaces; inactive memberships are excluded.
- Tenant bootstrap is tested under forced RLS; the test verifies the tenant row, owner membership and privileged-action audit event persisted.
- Tenant membership audit immutability is tested by attempting UPDATE and DELETE under a role that has those privileges, proving the trigger rather than ACL denies mutation.
- The rate-limit store has a PostgreSQL integration suite covering shared atomic counters, concurrency, decrement, reset and bounded expired-row cleanup. The inspected test uses its configured integration Pool; it does not establish that the restricted RLS test role is the same role or that the deployed Runtime login has the required grants.
- Web session refresh has PostgreSQL integration coverage for durable refresh reservation and token persistence. The inspected test creates an application Pool and a separate admin Pool, but does not establish use of the final deployed Runtime identity.
- OIDC login transaction unit tests verify SQL shape and store behavior with a test double; this is not an exact-Runtime PostgreSQL ACL test.

### 6.3 Remaining proof gaps after test reconciliation

1. The ephemeral RLS role is not a deployment identity and is created with test-specific grants. Its exact ACL set is not a final Runtime grant specification.
2. No test evidence in the inspected files proves the exact deployed Runtime login's effective `pg_roles`, inherited memberships, object ownership, PUBLIC grants, default privileges or SECURITY DEFINER EXECUTE rights.
3. The restricted RLS role's grants are not a least-privilege template: it includes extra tenant/invitation DML and deliberately broad audit-table DML for trigger testing.
4. No integrated exact-Runtime test currently demonstrates all shared-pool consumers together: tenant/bootstrap + domain financial routes + OIDC login/session lifecycle + rate limiter + global/tenant audit persistence.
5. The rate-limit and web-session integration suites use separately configured pools and credentials; their connection role must be identified before these suites can be accepted as Runtime ACL evidence.
6. The conditional `infinyx_app` grants in Migration 015 remain unproven for the actual application login.
7. Invitation delivery, recovery and outbox completion ownership remain unresolved; no unverified worker grant should be issued.

## 7. Updated disposition

The source-derived Runtime consumer inventory is expanded and test evidence is now distinguished from production-role proof. Existing PostgreSQL tests provide real evidence for RLS, workspace isolation, tenant bootstrap, membership audit immutability, rate limiting and session refresh under their respective test configurations.

**HOLD — INTEGRATION COVERAGE EXISTS, BUT THE EXACT DEPLOYED RUNTIME ROLE, EFFECTIVE PRIVILEGES, AND A COMPLETE SHARED-POOL ROLE TEST REMAIN UNVERIFIED.**

No database query, GRANT/REVOKE, role provisioning, credential change, migration execution, infrastructure provisioning, staging deployment, merge, release, provider activation or financial operation is authorized by this document.
