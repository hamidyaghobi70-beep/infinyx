# RINOVYX Security-Definer and Outbox Caller Audit R0.1

- **ID:** RINOVYX-SECURITY-DEFINER-OUTBOX-AUDIT-001
- **Revision:** R0.1
- **Date:** 2026-12-07
- **Status:** DRAFT — READ-ONLY SOURCE AUDIT; NOT FOUNDER-APPROVED
- **Audit baseline:** PR #143 head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`
- **Repository:** `hamidyaghobi70-beep/infinyx`
- **Scope:** Security-definer functions, function execution grants, invitation-token lookup, account/identity session-revocation outboxes, tenant bootstrap and database caller evidence.
- **Out of scope:** Live PostgreSQL catalog inspection, credential verification, grants/role changes, migration execution, worker provisioning, deployment, merge.

## 1. Executive result

**HOLD — Runtime function grants and outbox consumption are not proven.**

The inspected functions consistently pin `search_path` to `pg_catalog, public` and use schema-qualified references for privileged table access. This is a positive hardening measure, but it does not establish that the correct Runtime identity is the only principal allowed to execute them.

Two material gaps remain:

1. Migration 003 revokes PUBLIC execution on `lookup_tenant_for_invitation_token(bytea)`, and the application calls it from the invitation-acceptance transaction, but the inspected migrations do not grant EXECUTE to a named Runtime role. Any required grant therefore depends on out-of-band provisioning or an owner-level Runtime identity, neither of which is evidenced.
2. Migrations 010/013/015 create revocation outboxes and privileged completion functions. The inspected repository tree contains no worker/job/scheduler implementation and no source call site for either completion function. Session-store queries reject sessions while a corresponding outbox row remains pending. An unconsumed pending row can therefore keep affected sessions unusable.

These findings do not prove a live deployment is exploitable or that an external worker does not exist. They establish that repository and CI evidence do not currently demonstrate the required Runtime grants or outbox consumer.

## 2. Security-definer function inventory

| Function | Source | Purpose / caller | Evidence and status |
|---|---|---|---|
| `lookup_tenant_for_invitation_token(bytea)` | Migration 003 | Returns tenant ID for a hashed invitation token; called by `src/persistence/tenant-transaction.ts` | SECURITY DEFINER, pinned search_path, PUBLIC EXECUTE revoked; no explicit named-role GRANT found in migrations. **HOLD: required Runtime EXECUTE grant unproven.** |
| `initialize_user_account_security()` | Migration 012 | Trigger after user creation; initializes account security state and event | SECURITY DEFINER, pinned search_path, schema-qualified writes; trigger-owned path. |
| `record_user_account_security_transition()` | Migrations 012–014 | Trigger after account security state transition; records event and creates revocation outbox request | SECURITY DEFINER, pinned search_path, schema-qualified writes; trigger-owned path. |
| `complete_identity_session_revocation(uuid, uuid)` | Migration 015 | Revokes a user's web sessions and completes a matching pending identity outbox row | SECURITY DEFINER, pinned search_path; PUBLIC EXECUTE revoked; conditional GRANT to `infinyx_app`. No repository caller found. |
| `complete_user_account_session_revocation(uuid, uuid)` | Migration 015 | Revokes a user's web sessions and completes a matching pending account outbox row | SECURITY DEFINER, pinned search_path; PUBLIC EXECUTE revoked; conditional GRANT to `infinyx_app`. No repository caller found. |

The trigger functions in migrations 002, 003, 010, 012–014 and 020–021 that are not SECURITY DEFINER were not treated as privileged application-callable functions. Their trigger ownership, execution rights and table privileges still belong in the final catalog verification.

## 3. Function-specific findings

### 3.1 Invitation-token lookup

Migration 003 creates `lookup_tenant_for_invitation_token(bytea)` as SECURITY DEFINER with `SET search_path = pg_catalog, public`, reads `public.tenant_invitations`, and then executes `REVOKE ALL ... FROM PUBLIC`.

The application call site is in `src/persistence/tenant-transaction.ts`: the invitation acceptance flow calls `SELECT lookup_tenant_for_invitation_token($1)` before setting tenant-local context and proceeding with the tenant transaction.

No explicit GRANT EXECUTE for this function to `infinyx_app`, another Runtime role, or a Worker role was found in the inspected migration set. The function owner can execute it; a restricted Runtime role needs an explicit grant. The exact deployed ACL must be inspected before the invitation acceptance path can be accepted.

### 3.2 Session-revocation completion functions

Migration 015 creates both completion functions as SECURITY DEFINER, pins search_path, qualifies table references, locks the matching pending outbox row, revokes active web sessions for the matched user, and marks the outbox row completed.

The functions accept both an outbox UUID and user UUID. They require the pair to match a pending row, which prevents arbitrary completion by mismatched identifiers. They do not independently authenticate an end-user actor or enforce a tenant/user authorization context. Their EXECUTE grant must therefore be limited to a dedicated trusted consumer, not treated as an ordinary user-facing API permission.

Migration 015 conditionally grants EXECUTE to `infinyx_app` only if that role exists at migration time. It also restricts direct outbox UPDATE permissions and grants only attempts/error-field updates. The CI workflow applies migrations before creating `infinyx_session_test`; it does not create `infinyx_app` in the inspected job. Consequently, the conditional `infinyx_app` grant block is not exercised by that CI setup. This is not proof of the production migration order, but it is a concrete test-evidence gap.

### 3.3 Outbox consumer and session behavior

The baseline tree contains migrations and database functions for:
- `identity_session_revocation_outbox` (Migration 010);
- `user_account_session_revocation_outbox` (Migration 013);
- completion functions and conditional privileges (Migration 015).

The web session store checks both pending outboxes when creating, finding, touching and refreshing sessions. A pending row therefore acts as a session-denial condition until completion.

The inspected 254-entry baseline tree contains no `src/workers`, `src/jobs`, or scheduler directory. A source search for the two completion function names found no application call site. This is bounded repository evidence only; an external operator or separately deployed worker may exist, but no such contract, identity, command, or operational evidence was found in this audit.

**Required closure:** identify the actual consumer, its deployment/trigger mechanism, its database identity, its SELECT/UPDATE/EXECUTE grants, retry and poison-message behavior, and alerting for aged pending rows. If no consumer exists, implement and test one before enabling the affected account/identity lifecycle transitions in a real environment.

## 4. Tenant bootstrap and audit path

The tenant creation route in `src/api/tenant-router.ts` uses the shared PostgreSQL pool. It opens a transaction, sets transaction-local `app.user_id` and `app.tenant_id`, inserts the tenant, inserts the initial owner membership, inserts a `security_audit_events` row, and commits. These writes occur in one transaction; failures trigger rollback and an uncertain connection is discarded.

Migration 001 enables and FORCEs RLS on `tenants` and `tenant_memberships`. Migration 028 adds tenant policies and a tenant-insert condition that requires `app.user_id` to match the authenticated owner identity. Migration 020 enables and FORCEs RLS on `security_audit_events`, scopes rows using `app.tenant_id`, and installs an append-only trigger. The audit sink separately requires an active tenant transaction for tenant events and uses an explicit empty tenant context for global events.

The bootstrap route inserts the initial owner membership directly. The inspected Migration 002 lifecycle-audit constraint applies to membership UPDATE transitions, not the initial INSERT; the bootstrap route records a separate privileged tenant-creation security event. This is consistent with the inspected trigger scope and should not be misreported as a missing update-audit event.

## 5. Runtime identity and CI evidence

- `src/server.ts` creates one PostgreSQL pool through `createPostgresPool()` and passes it into the authenticated RINOVYX application.
- `src/persistence/postgres-pool-config.ts` reads a single `DATABASE_URL`; the inspected runtime configuration has no separate Runtime, Migrator or Worker connection variable.
- The CI PostgreSQL job runs `npm run db:migrate:up` before provisioning the restricted `infinyx_session_test` role.
- The test role is explicitly `NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`; its grants are test-specific and do not prove the deployed Runtime role.
- The CI job does not establish a real `infinyx_app` role before migrations. Migration 015's conditional role grant therefore remains untested in this workflow.
- No live database was queried. No credentials, roles, grants, or database objects were changed.

## 6. Required closure evidence

1. Capture the exact deployed Runtime role identity and attributes from PostgreSQL catalogs: `pg_roles`, `pg_auth_members`, `pg_class`, `pg_proc`, `pg_default_acl`, `pg_policies`, and effective ACL expansion.
2. Prove Runtime is neither superuser nor BYPASSRLS, does not own protected tables/functions, and cannot create roles, schemas, or privileged functions.
3. Explicitly grant only the invitation lookup function to the intended least-privilege consumer; add a positive integration test under that exact role and negative tests for PUBLIC and unrelated roles.
4. Decide whether revocation completion is performed by a dedicated Worker role. Do not grant completion functions to a general-purpose API role unless a reviewed threat model explicitly justifies it.
5. Add tests for both completion functions: matching pending pair succeeds once; wrong user/outbox pair, completed row, and unrelated caller cannot complete; session rows and outbox state change atomically.
6. Add a real consumer test covering polling/claiming, concurrent workers, retry/backoff, terminal failures, aged pending alerts, and eventual session recovery.
7. Add a migration test that provisions the intended role before applying migrations and asserts the exact resulting EXECUTE and column-level DML privileges.
8. Keep the migration role separate from Runtime. Do not infer a safe role split from the CI-only test role.
9. Verify bootstrap and invitation paths under the exact restricted Runtime identity, including RLS and append-only audit constraints.

## 7. Decision

**HOLD — NOT READY FOR RUNTIME DATABASE PRIVILEGE APPROVAL.**

The function search-path hardening is positive, and tenant bootstrap uses a transactionally consistent RLS context. However, invitation lookup execution rights, the actual Runtime role, and the revocation-outbox consumer remain unproven. No GRANT, role provisioning, migration execution, deployment, or merge is authorized by this audit.

## 8. Source evidence

All code evidence below is pinned to PR #143 baseline commit `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`.

- `migrations/003_tenant_invitations.cjs` — lookup function, SECURITY DEFINER, search_path, PUBLIC revoke.
- `src/persistence/tenant-transaction.ts` — invitation lookup call site and tenant context.
- `migrations/012_user_account_security_lifecycle.cjs` — account-security trigger functions.
- `migrations/013_account_session_revocation_outbox.cjs` and `migrations/014_account_recovery_workflow.cjs` — outbox production.
- `migrations/015_database_owned_session_revocation_completion.cjs` — SECURITY DEFINER completion functions and conditional role grants.
- `src/web/session-store.ts` — pending-outbox checks across session lifecycle.
- `.github/workflows/ci.yml` — migrations-before-test-role ordering.
- `src/server.ts` and `src/persistence/postgres-pool-config.ts` — one shared Runtime pool and single DATABASE_URL.
- `src/api/tenant-router.ts` — tenant bootstrap transaction.
- `migrations/001_initial_tenant_schema.cjs`, `002_membership_lifecycle.cjs`, `020_security_audit_events.cjs`, `021_append_only_tenant_membership_audit.cjs`, `028_authenticated_tenant_bootstrap.cjs` — RLS, audit and lifecycle constraints.
- `src/security/postgres-security-audit-sink.ts` — tenant/global audit insertion boundaries.

This report is a source-level audit, not proof of deployed PostgreSQL state.
