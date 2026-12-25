# RINOVYX Neon Staging — Role and SECURITY DEFINER Audit

**Date:** 2026-12-25  
**Environment:** Neon project `still-star-62000138`, branch `br-winter-queen-bglz74wu`, database `rinovyx_test`  
**Method:** read-only PostgreSQL catalog queries and source inspection on `integration/rinovyx-v1-staged-finance-20261222`. No grants, roles, functions, data, secrets, or migrations were changed.

## Executive result

**Status: BLOCKED for backend runtime connection.** The staging migration succeeded, but the live role topology is not ready for application runtime. The privileged migration login must not be used by the backend, and the intended separate runtime login does not yet exist.

## Verified live database facts

- Migration ledger: 183 unique migrations; migration IDs 039, 098 and 116 are present.
- Public schema: 194 `SECURITY DEFINER` functions; all 194 have a fixed `search_path`.
- `infinyx_app`: NOLOGIN, non-superuser, NOBYPASSRLS, no CREATEDB/CREATEROLE.
- `rinovyx_runtime`: does not exist.
- `rinovyx_app`: LOGIN, non-superuser, but has CREATEDB, CREATEROLE, REPLICATION and BYPASSRLS; it inherits membership in Neon-managed `neon_superuser`. It also owns 113 public SECURITY DEFINER functions. This is a migration identity, not a runtime identity.
- `rinovyx_app` is the only member recorded for `infinyx_app`, but that membership has both INHERIT and SET disabled. It does not establish a separate runtime principal.
- 104 SECURITY DEFINER functions are executable by the `infinyx_app` group. Of these, 55 are owned by the privileged migration login `rinovyx_app`.
- 37 SECURITY DEFINER trigger functions are owned by `rinovyx_app`; 87 SECURITY DEFINER functions owned by that login have `row_security=off`. These counts identify review scope, not 87 confirmed vulnerabilities.

## Findings

### F-01 — No separate runtime login; migration credential is privileged
**Severity: Critical release blocker**

The database has no `rinovyx_runtime` login. The available `rinovyx_app` login has broad role attributes and inherited Neon administrative membership. It owns 113 SECURITY DEFINER functions, and 55 of those functions are executable by the `infinyx_app` privilege group.

The current Render inventory has only the static preview; no backend runtime is deployed. Therefore this is not evidence that a running backend is currently using the migration login. It is a hard blocker against connecting or provisioning the backend until a separate, least-privilege runtime identity and secret are established and tested.

**Required correction:** create a separate LOGIN role with only the intended reviewed membership in `infinyx_app`; do not grant it membership in `rinovyx_app`, Neon admin roles, executor roles, or worker roles. Keep migration credentials isolated to the migration workflow. Validate the effective role attributes and privileges using the actual runtime identity before connection.

### F-02 — Live PUBLIC EXECUTE on platform permission-check function conflicts with migration source
**Severity: High**

Live ACL for `public.platform_check_permission(uuid,text)` includes `PUBLIC EXECUTE`:
`{=X/infinyx_platform_finance_executor,...}`.

The applied migration `039_platform_staff_authorization` is present in `pgmigrations`, and the current branch source explicitly contains:
- `REVOKE ALL ON FUNCTION public.platform_check_permission(uuid, text) FROM PUBLIC;`
- a grant of EXECUTE to `infinyx_app`.

The live ACL does not match that source expectation. The function checks that `app.user_id` matches the supplied actor and checks active staff/permission assignments, so this is not by itself proof of a privilege-escalation path. It does expose a permission-decision function to every database role with database/schema access and is a concrete source/live drift finding.

**Required correction:** reconcile the staging ACL with the migration ledger and exact applied SQL. A forward-only, reviewed ACL correction should revoke PUBLIC and preserve only the intended app-group grant. Do not edit the live database manually or weaken the actor checks.

### F-03 — Three trigger-only functions have default PUBLIC EXECUTE ACL
**Severity: Low / hardening**

These SECURITY DEFINER functions have NULL `proacl`, which means PostgreSQL default function privileges apply, including PUBLIC EXECUTE:
- `record_rinovyx_phone_otp_audit_event()`
- `validate_rinovyx_order_item_commission_rate()`
- `validate_rinovyx_phone_otp_acceptance()`

Catalog inspection confirms all three are attached to their intended table triggers. PostgreSQL does not permit trigger-returning functions to be invoked as ordinary SQL functions, so the PUBLIC ACL does not make these trigger functions directly callable through a normal SELECT. The remaining concern is least-privilege hygiene and ownership: all three are SECURITY DEFINER and owned by the privileged migration login.

**Required correction:** transfer ownership to narrowly scoped, NOLOGIN trigger-owner roles with only the exact table privileges needed, and revoke PUBLIC EXECUTE as a hardening measure. Prove trigger behavior and role requirements in a temporary rehearsal before staging application.

### F-04 — Migration-owned SECURITY DEFINER functions are a broad trust boundary
**Severity: High architectural blocker**

Catalog counts show 113 SECURITY DEFINER functions owned by `rinovyx_app`; 55 are executable by `infinyx_app`, 37 are attached trigger functions, and 87 have `row_security=off`. A fixed search_path is necessary but does not neutralize the owner’s privilege level or replace function-level authorization, tenant binding, idempotency and side-effect review.

The 55 app-group-executable functions include high-impact paths such as wallet-credit approval, manual refund completion, deposit verification, API-key lifecycle operations and delivery-deadline processing. Sampled definitions include explicit actor/context checks and idempotency in several privileged finance functions. This is encouraging but is not a complete review of all 104 functions.

**Required correction:** complete a function-by-function inventory. Move SECURITY DEFINER ownership away from the migration login to domain-specific NOLOGIN executor roles, grant only the exact underlying privileges, and separately isolate scheduled worker functions. Verify each caller, transaction context, tenant scope, authorization predicate, RLS behavior, and idempotency under integration tests.

### F-05 — Delivery-deadline worker shares the application privilege boundary
**Severity: Medium / pre-runtime blocker**

Migration 116 grants `infinyx_app` EXECUTE on `rinovyx_auto_confirm_expired_delivery_windows(integer)`. The source worker module calls this function using the general Postgres pool. The function is not PUBLIC-executable in the live ACL and applies a bounded batch with row locks and idempotent event insertion. Nevertheless, the worker operation is not isolated from the general app role.

**Required correction:** before runtime activation, decide and implement a dedicated worker identity/pool with a narrowly scoped grant, or document and test an explicit approved shared-role threat model. Do not enable a worker merely because the function exists.

## Positive evidence and false-positive controls

- The three trigger-only PUBLIC ACLs above are not directly invocable as ordinary SQL functions; they are attached triggers. Do not report them as direct public function-call exploits.
- The sampled finance functions `platform_approve_buyer_wallet_credit`, `platform_complete_manual_refund`, and `platform_verify_deposit_payment_declaration` contain active-staff/permission checks, actor-context matching, financial state validation, and/or idempotency guards. Their presence reduces risk but does not substitute for adversarial tests.
- The five Agentic API-key functions have explicit PUBLIC revocations in migration 098 and are granted to `infinyx_app`. The lookup function intentionally returns the stored digest by random key ID for server-side bearer-token verification; its safety depends on keeping database credentials and the lookup path behind trusted server code.
- No live data, ledger entries, role memberships, grants or function definitions were modified by this audit.

## Release blockers, in order

1. Provision and verify a separate low-privilege runtime login; prove the migration credential is never used by the backend.
2. Resolve the live/source ACL discrepancy for `platform_check_permission` through a reviewed forward-only migration and exact-staging verification.
3. Replace migration-login ownership on SECURITY DEFINER trigger functions and other high-impact routines with narrowly scoped executor roles.
4. Complete all 104 app-group-executable SECURITY DEFINER function reviews, including negative cross-tenant and unauthorized-caller tests.
5. Separate the delivery-deadline worker privilege boundary and validate its scheduling/operational behavior.
6. Re-run exact-head CI and security tests after any repository change; prior green results do not apply to a new SHA.

## Scope limits

This audit did not create or alter roles, grants, RLS policies, functions, data, secrets, storage objects, Render services, deployments, or production resources. It did not prove production readiness, provider-backed object-storage behavior, real SMS delivery, legal readiness, or real-money operations. PR #365 remains open and Draft; no merge or deployment is authorized by this report.
