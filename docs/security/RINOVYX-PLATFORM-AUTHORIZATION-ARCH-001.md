# RINOVYX Platform Authorization Architecture
**ID:** RINOVYX-PLATFORM-AUTHORIZATION-ARCH-001  
**Status:** DRAFT — NOT APPROVED  
**Scope:** PR #143, `feature/security-foundation-v1-integrated`  
**Baseline reviewed:** `492e3b9de50783f30cc8f74c3b4612b4188d5c43`

## 1. Objective

Separate authorization for RINOVYX platform personnel from authorization for store tenants. A store owner, administrator, manager, editor, or viewer must never acquire internal platform privileges through tenant membership. In particular, store personnel must not verify or reject a commission settlement payment.

This change does not redesign or replace OIDC authentication, JWKS validation, internal user mapping, PostgreSQL web sessions, CSRF protection, tenant transactions, or existing tenant RLS.

## 2. Existing foundation and verified gap

The reviewed PR already provides:
- OIDC issuer/subject verification and mapping to an internal `users.id`;
- PostgreSQL-backed web sessions and account/identity lifecycle checks;
- user-level `session_security_generation` and session invalidation in migration 038;
- tenant membership and operation-level permission checks;
- an append-only security audit contract and PostgreSQL sink.

The current tenant permission list includes `commission.payment.verify`; the owner permission set inherits every tenant permission. The commission verification route is tenant-authorized, and the rejection route uses `commission.manage`. Preventing only self-approval does not prevent another owner or store administrator from verifying a payment. This is an authorization-boundary defect.

## 3. Security domains

### Tenant domain
Existing roles remain tenant-scoped: `owner`, `admin`, `manager`, `editor`, `viewer`. Tenant permissions govern only resources belonging to that tenant.

### Platform domain
Platform staff authorization is independent. The authenticated internal user ID is the stable foreign-key identity; the staff assignment and active status are stored separately. OIDC claims and tenant roles are not sources of platform roles.

Proposed roles:
- `platform_finance_viewer`
- `platform_finance_verifier`
- `platform_finance_reviewer`
- `platform_access_admin`
- `platform_security_auditor`

Proposed permissions:
- `platform.finance.settlement.read`
- `platform.finance.payment.read`
- `platform.finance.payment.verify`
- `platform.finance.payment.reject`
- `platform.access.manage`
- `platform.security.audit.read`

All decisions are default-deny. Role-to-permission mapping is an explicit allow-list. Tenant roles never imply platform permissions; platform roles never imply tenant permissions.

## 4. Identity and data model

Reuse `users.id` as the canonical internal identity. Do not duplicate OIDC issuer/subject or create a second authentication account. Proposed additive tables:
- `platform_staff_accounts(user_id PK/FK users.id, status, created_by_user_id, status_changed_by_user_id, status_changed_at, created_at, updated_at)`
- `platform_roles(role_key PK, description, immutable system-role key)`
- `platform_role_permissions(role_key, permission_key, PK(role_key, permission_key))`
- `platform_staff_role_assignments(assignment_id, user_id, role_key, assigned_by_user_id, assigned_at, revoked_by_user_id, revoked_at)`

Role assignment history is append-only; revocation closes an assignment rather than deleting history. Enforce foreign keys, bounded status/role values, unique active assignments, indexes by user and role, and immutable audit-relevant identity fields. A preflight must verify the actual `users` and audit schemas before creating objects. Do not assume a table, column, RLS policy, or database role not confirmed by the migration chain.

Staff enrollment and initial role provisioning must be performed through a separately controlled operational process. There must be no public self-enrollment, default staff account, hard-coded bootstrap identity, or self-service elevation endpoint.

## 5. Platform principal and authorization contract

A platform principal is derived server-side from the already authenticated principal plus an active `platform_staff_accounts` row and active role assignments. It contains the internal user ID and the resolved platform permissions; no request body, query parameter, header, tenant membership, or OIDC custom role claim may supply these values.

The guard must:
1. reject absent or unauthenticated principals;
2. reject absent, disabled, or suspended staff accounts and inactive internal user accounts;
3. resolve active role assignments and explicit permissions through a narrowly scoped `SECURITY DEFINER` database function;
4. deny unknown permissions and empty assignments;
5. enforce the permission boundary in the same transaction as the protected operation;
6. record privileged actions and denials without leaking sensitive data.

The initial finance roles are platform-wide: authorized finance staff can review all RINOVYX settlements. The API does not accept a client-supplied tenant selector for platform finance. Any future regional or per-tenant staff scope requires a separate explicit authorization design.

Access administration must be distinct from finance authority. `platform_access_admin` alone cannot verify or reject payments. Finance viewers cannot mutate. Verifiers/reviewers receive only the explicitly assigned finance actions. Sensitive finance mutations must also require a recent MFA/step-up assertion from the verified identity provider; tenant role or an unverified request flag is never acceptable evidence.

## 6. Commission payment boundary

The store-facing payment-submission endpoint remains tenant-authorized with `commission.manage`. The store owner may submit payment details and evidence but cannot attest that the bank transfer was received.

Move verification and rejection to platform-only routes:
- `GET /platform/finance/settlements`
- `GET /platform/finance/payment-submissions` (pending review queue)
- `GET /platform/finance/payment-submissions/:paymentSubmissionId`
- `POST /platform/finance/payment-submissions/:paymentSubmissionId/verify`
- `POST /platform/finance/payment-submissions/:paymentSubmissionId/reject`

Remove `commission.payment.verify` from `TENANT_PERMISSIONS` and therefore from the owner role. The old tenant verification/rejection endpoints must fail closed (prefer a non-disclosing 404/403 contract) and must not mutate payment, statement, ledger, or audit state.

The platform verifier must preserve existing amount/currency/state checks, settlement advisory locking, row locking, idempotency, and ledger semantics. It must independently verify receipt in the RINOVYX bank account before marking the submission verified. The submitter must not approve their own submission. Verification/rejection, statement transition, ledger entry, and audit record must commit or roll back atomically in one PostgreSQL transaction. Do not use a tenant transaction or fabricate a tenant ID for a platform operation.

## 7. Session and role lifecycle

Changes to staff status or active role assignments must increment the existing `users.session_security_generation` under row lock and revoke active sessions in the same database transaction. Existing generation-match checks in the web-session store then invalidate prior sessions. A revoked/disabled employee must be denied even if a stale request carries a previously issued session cookie.

Do not alter the existing OIDC identity lifecycle semantics. Do not add a parallel session store.

## 8. Audit requirements

Use the existing append-only audit foundation where its schema and transaction contract support the required atomicity. Add explicit platform event types/reason codes through a compatible migration. Platform audit events must identify the internal actor, action, resource, outcome, correlation ID, and timestamp; they must not contain bank credentials, raw tokens, or unnecessary payment evidence.

If the existing sink cannot append through the same platform database transaction, extend its transaction abstraction or add a platform-specific append operation. Never claim atomicity while writing audit through a separate connection/transaction.

## 9. Files expected to change

Expected source changes:
- `src/security/tenant-authorization.ts`: remove tenant payment-verification permission.
- New `src/security/platform-authorization.ts`: platform principal resolution and default-deny permission guard.
- `src/api/platform-finance-router.ts`: platform-only finance read/verify/reject routes and transaction boundary without tenant context.
- Migration `039_platform_staff_authorization.cjs`: staff/role tables, session revocation, audit triggers, and narrowly scoped database functions.
- `src/api/rinovyx-authenticated-router.ts`: mount the platform router behind the existing authenticated API/CSRF boundary.
- `src/api/rinovyx-commission-router.ts`: disable legacy tenant verify/reject mutations; preserve store payment submission.
- `src/security/security-audit.ts` and/or `src/security/postgres-security-audit-sink.ts`: compatible platform audit event/transaction support.
- New unit and PostgreSQL integration tests for role isolation, route denial, transaction rollback, audit atomicity, and session invalidation.

The exact migration number must be selected only after checking the complete migration directory on the target branch. Do not assume 039 is unused.

## 10. Acceptance tests

1. Tenant owner/admin/manager/editor/viewer are denied platform finance operations, regardless of tenant permissions.
2. A user without an active staff account is denied.
3. Disabled staff and revoked assignments are denied.
4. Finance viewer can read but cannot verify/reject.
5. Finance verifier can verify only within authorized resource scope.
6. Access administrator without finance permission cannot verify/reject.
7. Payment submitter cannot verify their own submission.
8. A different store owner cannot verify another user's submission.
9. Legacy tenant verify/reject routes cannot mutate any record.
10. Incorrect amount, currency, statement state, or duplicate transition is rejected.
11. Verification updates payment state, statement, ledger, and audit atomically.
12. Audit persistence failure rolls back the financial mutation.
13. Staff status/role revocation invalidates all prior sessions through the existing generation boundary.
14. Tenant users without an active platform finance assignment are denied platform-wide finance reads and writes without disclosing resource existence.
15. Migration preflight fails safely on incompatible existing schema.

## 11. Out of scope and safety gates

- No OIDC provider changes or new provider credentials.
- No production database, external key manager, bank API, bank credential, or payment execution integration.
- No deployment, release, merge, or activation of live financial operations.
- No automatic staff enrollment or privileged bootstrap account.
- No claim of production readiness from unit tests alone; PostgreSQL integration and exact-head CI are required.

## 12. Implementation status — 2026-12-07

The following limited hardening has been committed to this PR branch:
- Migration 039 adds platform staff accounts, explicit platform roles/permissions, append-only role assignment history, and staff-session generation invalidation/revocation.
- `src/security/platform-authorization.ts` adds a database-backed, default-deny platform permission resolver. It calls a narrowly scoped database function; the application role has no direct SELECT access to staff accounts or role assignments.
- `commission.payment.verify` has been removed from tenant permissions.
- Legacy tenant-facing payment verify/reject endpoints now return a non-disclosing 404 and perform no financial mutation.
- Unit tests and migration syntax validation have been updated.

Implemented in the branch:
- Migration 039 creates the independent platform staff/role/permission model and session-revocation triggers.
- A dedicated `NOLOGIN BYPASSRLS` database role owns only narrowly scoped SECURITY DEFINER finance functions. The application role receives EXECUTE on those functions, not membership in the privileged role or direct cross-tenant finance-table access.
- Migration 039 defines `infinyx_app` as a `NOLOGIN NOBYPASSRLS` group role with EXECUTE-only grants for platform functions. A separately managed application login role must be granted membership in `infinyx_app` during controlled database provisioning; this PR creates neither a login role nor a membership.
- The database functions re-check active staff, active user account, explicit platform permission, payment submitter separation, settlement state, amount and currency; they update payment, statement, ledger, and global platform audit in the same database transaction.
- `src/api/platform-finance-router.ts` exposes platform-only settlement/payment reads and verify/reject actions behind the existing authenticated API and CSRF boundary. The finance API includes a pending-submission queue so authorized staff can discover records awaiting reconciliation.
- The legacy tenant verify/reject routes are disabled and return a non-disclosing 404.
- Tests provision an isolated platform finance verifier and exercise verification through the platform route; they also verify that a store owner without platform staff authority is denied and that the payment remains submitted.
- The isolated integration application role receives EXECUTE on platform functions only; it is explicitly tested as unable to SELECT the platform staff directory.

Still not authorized or completed:
- No production employee account or role assignment has been provisioned.
- The current authenticated-principal/session contract does not yet retain verified OIDC `auth_time`/`acr`/`amr` evidence. MFA step-up enforcement for verify/reject is therefore a mandatory pre-production gate; finance routes remain unactivated in the default runtime until this is implemented and independently tested.
- No live bank-account connectivity or automatic bank-receipt verification exists; the verifier's independent bank reconciliation remains an operational control.
- No production database role or migration has been applied outside CI.
- No merge, release, deployment, production configuration, or live financial operation has occurred.

Verification status must be taken from the exact current branch head. Typecheck, build, migration syntax checks, Node 22 unit/API suite, Node 24 security suite, PostgreSQL migration application, and real PostgreSQL integration are required. A failed or pending exact-head job blocks approval.

Founder authorization for implementation does not authorize merge, release, deployment, production configuration, staff provisioning, or live financial operations.
