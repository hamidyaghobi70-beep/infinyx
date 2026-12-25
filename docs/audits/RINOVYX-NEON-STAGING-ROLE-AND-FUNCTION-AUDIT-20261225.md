# RINOVYX Neon Staging — Role and SECURITY DEFINER Audit

> **Superseding live read-only update — 2026-12-25:** The older audit snapshot below predates the dedicated runtime login and applied migrations 198–199. Do not use its earlier statements that `rinovyx_runtime` does not exist, that migration 198 is pending, or that PUBLIC can execute the platform permission checker. Current verified state: 195 unique migration entries (latest `199_rinovyx_bind_seller_referral_to_authenticated_context`); `rinovyx_runtime` exists, is LOGIN/INHERIT, non-superuser, non-createdb/non-createrole/non-replication/non-bypassrls, and inherits only `infinyx_app`; 194 SECURITY DEFINER functions all have pinned search_path; 99 are executable by runtime, 50 of those are owned by privileged migration identity `rinovyx_app`; zero have PUBLIC EXECUTE; 147 public tables, 120 with RLS and FORCE RLS, 27 without RLS. Migrations 198 and 199 are applied; runtime, app group and PUBLIC all lack EXECUTE on the deferred cross-tenant delivery-deadline worker. Migration 199's seller-referral function checks both `app.user_id` and `app.tenant_id`. Migration 200 is present on the feature branch but not applied. Provider-backed object-storage tests and the complete function-by-function security review remain open.
>
> This update was obtained through read-only Neon catalog queries. No database changes, migration execution, grant changes, role changes or secret changes were performed for this update.

**Date:** 2026-12-25  
**Environment:** Neon project `still-star-62000138`, branch `br-winter-queen-bglz74wu`, database `rinovyx_test`  
**Method:** read-only PostgreSQL catalog queries, function-definition review and repository source inspection on `integration/rinovyx-v1-staged-finance-20261222`. No grants, roles, functions, data, secrets or migrations were changed.

## Executive result

**Status: BLOCKED for backend runtime connection.** The staging migrations are applied and the catalog is reviewable, but the live role topology is not ready for application runtime. The privileged migration login must never be used by the backend, a separate runtime login does not exist, and several system/worker functions remain callable through the shared application privilege group.

This is a staging audit, not a production security certification. The 104 application-executable functions have been inventoried at catalog level and sampled across financial, buyer, identity, API-key and worker paths. Adversarial negative tests and full line-by-line review of every function are still required before release.

## Verified live database facts

- Migration ledger: **183 unique migrations**; migration IDs 039, 098 and 116 are present.
- Public schema: **194 SECURITY DEFINER functions**; all 194 have a fixed `search_path`.
- `infinyx_app`: NOLOGIN, non-superuser, NOBYPASSRLS, no CREATEDB/CREATEROLE.
- `rinovyx_runtime`: does not exist.
- `rinovyx_app`: LOGIN, non-superuser, but has CREATEDB, CREATEROLE, REPLICATION and BYPASSRLS; it inherits membership in Neon-managed `neon_superuser`. It owns **113** public SECURITY DEFINER functions. This is a migration identity, not a runtime identity.
- `rinovyx_app` is the only member recorded for `infinyx_app`, but that membership has both INHERIT and SET disabled. It does not establish a separate runtime principal.
- **104** SECURITY DEFINER functions are executable by the `infinyx_app` group. Of these, **55** are owned by the privileged migration login `rinovyx_app`.
- **94 of the 104** application-executable SECURITY DEFINER functions have `row_security=off`. This is a review-scope count, not a finding that 94 functions are vulnerable. Many contain explicit actor/tenant checks or call a dedicated identity helper.
- Of the 113 functions owned by `rinovyx_app`, **87** have `row_security=off`; **37** of its owned SECURITY DEFINER functions are trigger functions. There are **47** SECURITY DEFINER trigger functions in total.
- Four SECURITY DEFINER functions have effective PUBLIC EXECUTE: one ordinary function (`platform_check_permission`) and three trigger-returning functions. The trigger functions cannot be invoked as ordinary SQL functions.
- A catalog review of the 146 public tables found 119 with both RLS enabled and FORCE RLS. The remaining 27 have no RLS; four of those expose SELECT only to `infinyx_app` (commission category rates, commission policy versions, deposit contract versions and seller delivery policy state), while none of the 27 grants direct INSERT, UPDATE or DELETE to that role. The other 23 have no direct CRUD grants.
- The private Neon staging object-storage bucket exists but is empty. A single non-sensitive presigned PUT smoke test was attempted, but the execution environment could not resolve the Neon storage hostname; the bucket was rechecked and remained empty, so no object was created. Provider-backed PUT/HEAD/GET/DELETE and reconciliation tests remain outstanding.

## Findings

### F-01 — No separate runtime login; migration credential is privileged
**Severity: Critical release blocker**

The database has no `rinovyx_runtime` login. The available `rinovyx_app` login has broad role attributes and inherited Neon administrative membership. It owns 113 SECURITY DEFINER functions, and 55 of those functions are executable by the `infinyx_app` privilege group.

The current Render inventory has only the static preview; no backend runtime is deployed. Therefore this is not evidence that a running backend is currently using the migration login. It is a hard blocker against connecting or provisioning the backend until a separate, least-privilege runtime identity and secret are established and tested.

**Required correction:** create a separate LOGIN role with only the intended reviewed membership in `infinyx_app`; do not grant it membership in `rinovyx_app`, Neon admin roles, executor roles or worker roles. Keep migration credentials isolated to the migration workflow. Validate effective role attributes and privileges using the actual runtime identity before connection.

### F-02 — Live PUBLIC EXECUTE on platform permission-check function conflicts with migration source
**Severity: High**

Live ACL for `public.platform_check_permission(uuid,text)` includes PUBLIC EXECUTE and has no explicit `infinyx_app` grant; the app group can currently execute it only because PUBLIC can. The applied migration `039_platform_staff_authorization` is present in `pgmigrations`, and the current branch source explicitly contains both:
- `REVOKE ALL ON FUNCTION public.platform_check_permission(uuid, text) FROM PUBLIC;`
- a grant of EXECUTE to `infinyx_app`.

The live ACL does not match that source expectation. The function checks that `app.user_id` matches the supplied actor and checks active staff/permission assignments, so this is not by itself proof of a privilege-escalation path. It does expose a permission-decision function to every database role with database/schema access and is a concrete source/live ACL drift finding. The exact cause of the drift has not yet been established; the migration ledger alone does not prove that the current source text was the exact SQL applied historically.

**Correction prepared in the PR, not yet applied to staging:** forward-only migration 189 revokes PUBLIC EXECUTE, explicitly grants EXECUTE to `infinyx_app`, and revokes PUBLIC EXECUTE by default for future functions created by `rinovyx_app`. A PostgreSQL integration test verifies the checker stays app-callable but not publicly callable. Do not edit the live database manually or weaken actor checks.

### F-03 — Three trigger-only functions have default PUBLIC EXECUTE ACL
**Severity: Low / hardening**

These SECURITY DEFINER functions have NULL `proacl`, so PostgreSQL default function privileges include PUBLIC EXECUTE:
- `record_rinovyx_phone_otp_audit_event()`
- `validate_rinovyx_order_item_commission_rate()`
- `validate_rinovyx_phone_otp_acceptance()`

Catalog inspection confirms all three are attached to their intended table triggers. Their current `proacl` is NULL, so both PUBLIC and the app group inherit default EXECUTE; PostgreSQL does not permit trigger-returning functions to be invoked as ordinary SQL functions, so these ACLs do not make the trigger functions directly callable through a normal SELECT. The remaining concern is least-privilege hygiene and ownership: all three are SECURITY DEFINER and owned by the privileged migration login.

**Correction prepared in the PR, not yet applied to staging:** migration 189 revokes PUBLIC EXECUTE on all three trigger functions and changes `rinovyx_app` default function privileges so future functions do not inherit PUBLIC EXECUTE. Ownership transfer to narrowly scoped, NOLOGIN trigger-owner roles remains a separate hardening task. Prove trigger behavior and role requirements in a temporary rehearsal before staging application.

### F-04 — Migration-owned SECURITY DEFINER functions are a broad trust boundary
**Severity: High architectural blocker**

Catalog counts show 113 SECURITY DEFINER functions owned by `rinovyx_app`; 55 are executable by `infinyx_app`, 37 are attached trigger functions, and 87 have `row_security=off`. A fixed search_path is necessary but does not neutralize the owner’s privilege level or replace function-level authorization, tenant binding, idempotency and side-effect review.

The 55 app-group-executable functions include high-impact paths such as wallet-credit approval, manual refund completion, deposit verification, API-key lifecycle operations and delivery-deadline processing. Sampled financial functions include active-staff/permission checks, actor-context matching, financial state validation and idempotency guards. This is positive evidence, but it does not replace adversarial tests for cross-tenant access, duplicate execution and unauthorized actors.

**Required correction:** move SECURITY DEFINER ownership away from the migration login to domain-specific NOLOGIN executor roles, grant only exact underlying privileges, and separately isolate scheduled worker functions. Verify each caller, transaction context, tenant scope, authorization predicate, RLS behavior and idempotency under integration tests.

### F-05 — Delivery-deadline worker shares the application privilege boundary
**Severity: High / pre-runtime blocker**

Migration 116 grants `infinyx_app` EXECUTE on `rinovyx_auto_confirm_expired_delivery_windows(integer)`. The source worker module calls this function using the general Postgres pool. The function has no `app.user_id` caller-context check; it is a system operation that selects expired workflows, locks order rows with SKIP LOCKED, changes workflow state and appends an idempotent system event.

The function is not PUBLIC-executable, but the shared app group can call it. This means any trusted code path holding the general application DB role can trigger a system-wide batch operation. It is not evidence of an externally reachable endpoint, but it is an avoidable privilege-boundary weakness.

**Required correction:** give the deadline worker a separate database identity/pool and grant the function only to that identity. Remove the worker grant from the general app group in a forward-only migration after verifying the dedicated worker path in a disposable rehearsal.

### F-06 — Buyer engagement functions use a shared actor-validation helper
**Severity: Positive control / verify in integration tests**

Ten buyer-engagement functions do not contain a direct `current_setting('app.user_id')` expression. Inspection of their shared helper, `rinovyx_buyer_engagement_actor()`, confirms that it reads the transaction-local `app.user_id`, rejects missing or malformed context, and returns the authenticated actor. The saved products, sellers, searches and preferences are then scoped to that actor.

This is an intentional shared authorization boundary, not a missing authorization check. It still requires negative integration tests proving that a missing context and a different buyer context cannot read or mutate another buyer's records.

### F-07 — Session-revocation completion helpers are callable by the general app group
**Severity: Medium / pre-runtime hardening**

`complete_identity_session_revocation(uuid,uuid)` and `complete_user_account_session_revocation(uuid,uuid)` are SECURITY DEFINER functions owned by `rinovyx_app`, executable by `infinyx_app`, and do not bind their operation to `app.user_id`. They require a matching pending outbox ID and user ID, lock the outbox row, revoke sessions for that user and mark the outbox row complete.

The migration source grants these helpers to the general application group. Repository search did not identify a normal seller/API route that calls them; their intended consumer is a controlled session-revocation completion path. Their current grant therefore deserves review rather than being assumed necessary.

**Required correction:** identify and test the exact outbox worker caller. If these are worker-only, move EXECUTE to a dedicated NOLOGIN identity/worker boundary and remove the general app grant in a forward-only migration. Preserve the outbox locking and idempotency semantics.

### F-08 — External identity lifecycle lock is an app-group security boundary
**Severity: Medium / architecture review**

`lock_active_external_identity_lifecycle(uuid,text,text)` is executable by `infinyx_app` and intentionally does not use a transaction-local app user context. It is called by `src/web/session-store.ts` during the authenticated external-identity/session lifecycle path. The function matches user ID, issuer and subject against an active external identity, locks the lifecycle row and returns the lifecycle/session generation values; its internal user-lock helper is not granted to the app group.

This is not a confirmed vulnerability: the caller is part of the authentication/session establishment flow. However, the function is a privileged identity primitive and should not be casually exposed to unrelated business modules. Keep it behind the trusted session-store path and consider a dedicated identity executor role when runtime identities are separated.

### F-09 — Agentic API-key lookup and touch are intentionally server-only primitives
**Severity: Medium / trust-boundary requirement**

The five API-key lifecycle functions have explicit PUBLIC revocations in migration 098 and are granted to `infinyx_app`. Create/list/revoke bind the actor to `app.user_id` and tenant scope. Lookup returns the stored digest and key metadata by random key ID; touch updates last-used time only when both key ID and digest match.

The lookup/touch functions do not require a user context because they are used during trusted server-side bearer-token verification. Their safety depends on keeping the database credential and lookup path behind trusted server code. They must not be exposed as direct public SQL or user-controlled API operations. The runtime DB credential separation in F-01 is therefore a prerequisite.

### F-10 — Buyer wallet summary performs idempotent creation during a read
**Severity: Low / behavior to document**

`rinovyx_get_buyer_wallet_summary()` creates the buyer's wallet row if one does not yet exist, using `ON CONFLICT DO NOTHING`, before returning its balance. The operation is idempotent and actor-scoped, but a GET-like summary operation has a write side effect. Keep this explicit in the API contract and ensure it cannot create duplicate wallets or ledger entries under concurrent requests. It must not be mistaken for a credit, deposit or financial transaction.

### F-11 — Legacy direct-settlement order writers remain executable by the app group
**Severity: High / financial-model bypass risk**

The live database still grants `infinyx_app` EXECUTE on two overloads of `rinovyx_submit_encrypted_direct_settlement_order_intent` (the 12-argument and 13-argument wrappers). These legacy functions create storefront orders under the old `storefront-direct-settlement-v1` terms, rather than the current deposit-based V1 model. They are not PUBLIC-executable.

The current public storefront router calls `rinovyx_submit_storefront_order_intent_with_attribution`, which delegates to `rinovyx_submit_encrypted_deposit_order_intent` and creates immutable deposit snapshots. Repository search found no active API route calling the old direct-settlement wrappers. However, the wrappers remain callable by the general app privilege group, and the Core business-readiness module had incorrectly required their presence as a capability dependency. This leaves an unnecessary legacy path available to trusted application code and risks reintroducing a checkout path that bypasses the platform deposit model.

**Correction prepared in the PR, not yet applied to staging:** forward-only migration 188 revokes PUBLIC and `infinyx_app` execution from all five direct-settlement overloads; the Core readiness module now checks the active deposit-based writer and attribution wrapper; a PostgreSQL integration test asserts legacy signatures are inaccessible while the current deposit writer remains executable. This correction must pass exact-head CI and then be applied to staging before runtime activation.

## Positive evidence and false-positive controls

- All 194 SECURITY DEFINER functions have a fixed search_path; no dynamic SQL execution pattern was detected in the 104 app-executable function definitions during the catalog scan.
- The three trigger-only PUBLIC ACLs are not directly invocable as ordinary SQL functions. Do not report them as direct public function-call exploits.
- Buyer engagement functions call a helper that validates the transaction-local authenticated buyer identity before accessing buyer-owned records.
- The sampled finance functions `platform_approve_buyer_wallet_credit`, `platform_complete_manual_refund` and `platform_verify_deposit_payment_declaration` contain authorization/context and state/idempotency controls. Adversarial tests remain required.
- The five Agentic API-key functions have explicit PUBLIC revocations in migration 098. The lookup/touch functions are intended only for server-side credential verification.
- No live data, ledger entries, role memberships, grants or function definitions were modified by this audit.

## Release blockers, in order

1. Provision and verify a separate low-privilege runtime login; prove the migration credential is never used by the backend.
2. Pass exact-head CI, then apply and verify migration 189 in staging to correct PUBLIC function ACLs and future function defaults.
3. Isolate `rinovyx_auto_confirm_expired_delivery_windows` behind a dedicated worker identity.
4. Review the two session-revocation completion helper grants and move them to the intended worker boundary if they are worker-only.
5. Replace migration-login ownership on SECURITY DEFINER trigger functions and other high-impact routines with narrowly scoped executor roles.
6. Apply and verify migration 188 in staging to revoke legacy direct-settlement writers after its exact-head tests pass.
7. Complete adversarial cross-tenant, unauthorized-caller, idempotency and race tests for all 104 app-group-executable functions.
8. Prove private object-storage PUT/HEAD/GET/DELETE and cleanup/reconciliation behavior in staging.
9. Re-run exact-head CI and security tests after each repository change; prior green results do not apply to a new SHA.

## Scope limits

This audit did not create or alter roles, grants, RLS policies, functions, data, secrets, storage objects, Render services, deployments or production resources. It did not prove production readiness, provider-backed object-storage behavior, real SMS delivery, legal readiness or real-money operations. PR #365 remains open and Draft; no merge or deployment is authorized by this report.

## Runtime identity follow-up — 2026-12-25 07:19 UTC

The F-01 statements above record the earlier audit snapshot and are superseded in part by a subsequent, read-only verification against the dedicated staging branch `rinovyx-v1-staging-20261225`:

- A connection using `rinovyx_runtime` to `rinovyx_test` succeeded and returned PostgreSQL 17.12.
- The connected identity was confirmed as LOGIN, INHERIT, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION and NOBYPASSRLS.
- `pg_has_role(current_user, 'infinyx_app', 'USAGE')` returned true.
- A follow-up catalog query against `pg_catalog.pg_roles` succeeded. An attempted query of `public.pgmigrations` was denied, which is consistent with the runtime role not receiving access to the migration ledger; no privilege was broadened to make that query succeed.
- The prior statement that `rinovyx_runtime` did not exist is therefore stale. F-01 is **partially remediated at the identity/connectivity layer**, not closed: the credential has not been installed in an application host, the exact effective table/function grant set still requires a complete audit, and the authenticated application has not passed an end-to-end startup and API test using this identity.
- This follow-up changed no database object, role, grant, data, secret or deployment.

All other findings and release gates remain in force. In particular, do not use `rinovyx_app` as the application runtime login, and do not treat successful `SELECT version()` as proof that the full API authorization boundary is ready.

### Effective table grants observed through `rinovyx_runtime`

A further read-only catalog query on the same staging branch found:

- Public schema: USAGE = true; CREATE = false.
- 49 public tables with effective SELECT, 26 with INSERT, 6 with UPDATE and 0 with DELETE.
- The six UPDATE-capable tables are `rinovyx_order_stock_reservations`, `rinovyx_private_product_images`, `rinovyx_rina_conversations`, `rinovyx_rina_leads`, `rinovyx_rina_prospect_preferences` and `rinovyx_seller_receiving_details`. These remain subject to the existing RLS/tenant policy and route-level review; this aggregate is not a security certification.
- `security_audit_events` is INSERT-only for this role in the observed effective privilege set.

This confirms the runtime identity is not a blanket read/write/delete login, but its six UPDATE grants and complete function-execution set still require a focused least-privilege review before release.


## Current staging verification follow-up — 2026-12-25

This read-only follow-up supersedes stale counts and statuses in earlier sections where they conflict with the current staging catalog. It reflects the live branch `br-winter-queen-bglz74wu`, database `rinovyx_test`, and repository candidate at the time of review.

### Runtime identity and effective database boundary

- A direct Neon connection using `rinovyx_runtime` confirmed both `current_user` and `session_user` are `rinovyx_runtime`.
- The runtime can INSERT into `security_audit_events`, cannot SELECT `orders`, and cannot SELECT the migration ledger `public.pgmigrations`.
- The active deposit-based order-intent writer is executable by runtime. The legacy direct-settlement writer overloads are not executable by either `rinovyx_runtime` or `infinyx_app`.
- The delivery-deadline batch function `rinovyx_auto_confirm_expired_delivery_windows(integer)` is not executable by either runtime or the shared application role. Its remaining owner privilege belongs to the isolated migration identity; the Render profile also keeps the deadline worker disabled.
- Runtime has zero direct table grants. Its effective inherited table privileges cover 50 tables for SELECT, 27 for INSERT, 6 for UPDATE and 0 for DELETE. All six UPDATE-capable tables were verified to have both RLS and FORCE ROW LEVEL SECURITY enabled, with applicable policies present. This is a least-privilege inventory, not proof that every policy is correct under every adversarial input.
- The six UPDATE-capable tables are `rinovyx_order_stock_reservations`, `rinovyx_private_product_images`, `rinovyx_rina_conversations`, `rinovyx_rina_leads`, `rinovyx_rina_prospect_preferences` and `rinovyx_seller_receiving_details`.

### SECURITY DEFINER and migration state

- The live catalog contains 194 public SECURITY DEFINER functions.
- All 194 have a pinned `search_path`; none is executable by PUBLIC.
- 99 are executable by `rinovyx_runtime`. This remains a function-by-function review scope; the aggregate count must not be interpreted as approval of all 99 routines.
- Migrations 188 through 199 are present in `public.pgmigrations`, including legacy direct-settlement revocation (188), PUBLIC ACL/default hardening (189), worker privilege isolation (190 and 198), runtime ACL setup (191), platform permission checker ACL correction (193), image quota/size enforcement (194–197), and authenticated seller-referral context binding (199).
- The earlier findings for legacy direct-settlement execution and the shared runtime delivery-deadline worker grant are remediated in the current staging catalog. Ownership of remaining SECURITY DEFINER functions and adversarial authorization/context tests remain open.
- Transaction-local `app.user_id` and `app.tenant_id` values are context selectors, not cryptographic identity tokens. RLS is defense in depth against ordinary application paths; a compromised runtime credential or arbitrary SQL execution remains a separate threat-model boundary and must not be described as closed by GUC matching alone.

### Private media and release boundary

- Neon object storage is enabled and contains the private bucket `rinovyx-private-assets`; the bucket reports `private` access and currently has zero objects. No Neon Function triggers are configured.
- The live image metadata table enforces a 10 MiB per-file constraint and a separate 100 MiB aggregate tenant quota trigger. The provider-backed PUT/HEAD/GET/DELETE round trip remains unverified; the runtime attestation flag must stay false until provider privacy and end-to-end behavior are independently verified.
- Render's free-staging blueprint plan is valid and contains 11 manual environment values. `RINOVYX_REAL_MONEY_ENABLED` is explicitly `false`; bank destination details are omitted from this staging blueprint. The plan has not been applied and no backend service has been created. The workspace still lists only the pre-existing static preview.
- PR #365 remains open and Draft, with no merge or deployment. The exact candidate SHA and CI results must be refreshed after every subsequent repository commit.

No live role, grant, function, data, secret, object, trigger, Render service or deployment was changed by this read-only follow-up.
