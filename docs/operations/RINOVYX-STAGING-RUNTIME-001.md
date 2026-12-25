> **SUPERSEDED OPERATIONAL SNAPSHOT — 2026-12-25**
>
> This document records an earlier Private Staging proposal. For the current RINOVYX V1 Free Staging design, use `docs/operations/RINOVYX-FREE-HOSTING-PROFILE-20261225.md` and the current evidence in PR #365. Do not follow older statements below that say the Neon branch has no migrations or that the current target is a private Render service with a persistent disk.
>
> **Current verified state (read-only checks):**
> - Neon project `still-star-62000138`, branch `br-winter-queen-bglz74wu`, database `rinovyx_test`, PostgreSQL 17.12. A fresh read-only ledger query on 2026-12-25 returned **195 unique entries**; latest applied migration is `199_rinovyx_bind_seller_referral_to_authenticated_context`.
> - A direct connection as `rinovyx_runtime` succeeded. It is a separate LOGIN from database-owner/migration identity `rinovyx_app`. Read-only role inspection confirms `rinovyx_runtime` is non-superuser, non-BYPASSRLS, non-CREATEROLE, non-CREATEDB and non-replication; it inherits only the NOLOGIN `infinyx_app` application privilege group. The `rinovyx_app` role is the Neon database owner and inherits `neon_superuser` privileges, so it must never be used by the application runtime. Render's `DATABASE_URL` must use the dedicated `rinovyx_runtime` credential.
> - Neon private bucket `rinovyx-private-assets` exists and is empty. Provider-backed object PUT/HEAD/GET/DELETE, isolated cleanup-worker credentials, and durable physical cleanup remain unverified; product-image upload remains fail-closed.
> - Current public schema inventory: 147 tables, 120 with RLS enabled and forced. A read-only catalog inventory found 194 SECURITY DEFINER functions, 100 executable by `rinovyx_runtime`; all 194 pin `search_path`, and none grants EXECUTE to PUBLIC. Function-by-function authorization/tenant-scope review remains a pilot gate. The executor/worker roles inspected are NOLOGIN and have no SUPERUSER, CREATEDB, CREATEROLE or replication attributes; selected executor roles use BYPASSRLS behind their SECURITY DEFINER boundaries. Migrations 198 and 199 have since been applied on the dedicated Neon staging branch. A fresh read-only check confirms that `rinovyx_runtime`, `infinyx_app` and PUBLIC all lack EXECUTE on the deferred two-hour cross-tenant delivery-deadline worker; migration 199 also binds seller-referral attribution to authenticated user and tenant context. Migration 200 is a newer code-branch cleanup and remains unapplied.
> - Render workspace contains only the existing `rinovyx-preview` static site. Blueprint `exs-dcn1oncs728c73ctc810` has a reviewed Free web-service plan for Frankfurt, with root and wildcard domains, but has zero provisioned resources. The plan requires 11 manual environment values and generates 5 secrets. No approval, service creation, deployment, or billing change has occurred.
> - The Render Free web service has no persistent disk and may sleep when idle. The delivery-deadline worker remains disabled. OIDC/MFA provider claims and callback values are not yet established.
> - The registrar nameserver update and Cloudflare activation have not been independently verified by this document. Do not infer DNS readiness from a Cloudflare zone export alone.
>
> **Release boundary:** this status does not authorize Blueprint approval, service provisioning, deployment, merge, production migration, paid upgrades, real-money transactions, or enabling automated delivery deadlines. Keep all of those gated by the existing explicit approval rules.
>
> This banner supersedes conflicting historical operational statements below; the older proposal is retained only as an audit trail.

# RINOVYX Private Staging Runtime — R0.1

- ID: RINOVYX-STAGING-RUNTIME-001
- Status: RENDER BLUEPRINT CREATED — INFRASTRUCTURE PLAN BLOCKED BY BILLING SETUP
- Approval boundary: Founder authorized private-staging provisioning and initial staging deployment; Render has not applied any resources. Production release, live payments and database migrations remain separately gated.
- Runtime environment: `RINOVYX_DEPLOYMENT_ENV=private-staging`
- Node environment: `NODE_ENV=staging`
- Hosting provider: Render selected by Founder; connected workspace inspected on 2026-12-21 and contains no RINOVYX services
- Blueprint `exs-dck7cg40916s73ctp0qg` created with `render.yaml`; first plan failed with Render `need_payment_info`. No service or disk has been created. Billing setup and cost review are still required.

## 1. Purpose

Provide an isolated, non-production runtime for acceptance testing with synthetic data. This configuration does not authorize public launch, production traffic, customer-data onboarding, financial execution, provider activation, or agent activation.

## 2. Runtime safeguards

Private Staging is an explicit deployment mode. It does not change the Production loopback restriction and does not make authenticated API activation available in Production.

Required settings:

- `RINOVYX_DEPLOYMENT_ENV=private-staging`
- `NODE_ENV=staging`
- `HOST=0.0.0.0` (accepted only in the explicit Private Staging mode)
- `RINOVYX_AUTHENTICATED_API_ENABLED=true`
- `AUDIT_DB_PATH=/data/audit.sqlite` (inside the persistent volume)
- `DATABASE_SSL=require`
- `DATABASE_SSL_CA` and `DATABASE_SSL_SERVERNAME` for verified PostgreSQL TLS
- `DATABASE_URL` for a dedicated staging-only PostgreSQL database.
- `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_REDIRECT_URI`, `PUBLIC_ORIGIN`, and `API_AUDIENCE` for a dedicated staging OIDC realm/client.
- `SESSION_ENCRYPTION_KEY_BASE64`, `TRANSACTION_ENCRYPTION_KEY_BASE64`, and `RATE_LIMIT_HASH_KEY_BASE64`: three independent canonical Base64 encodings of 32 random bytes.
- `PORT` may be supplied by the selected hosting platform; otherwise the runtime default is 3000.

The runtime checks required values and rejects incomplete configuration before opening the listener. PostgreSQL TLS certificate and server identity are validated by the PostgreSQL pool configuration builder. Before the listener opens, startup also checks the presence of the complete identity, seller, marketing, settlement, suspension, dispute, adjustment and platform-finance table inventory. This is a presence check only; it does not prove grants, RLS policies, schema equivalence, backup readiness or production data correctness.

## 3. Render target — Blueprint prepared, not provisioned

Render is the Founder-selected hosting provider for the first Private Staging runtime. The connected Render workspace was inspected on 2026-12-21; its service inventory was empty. Therefore no RINOVYX web service, background worker, database, disk, Blueprint or deployment currently exists in that workspace.

The initial runtime candidate is the repository's Node.js application, declared as a private service (`pserv`) in `render.yaml`:
- Repository: `hamidyaghobi70-beep/infinyx`.
- Branch: `integration/rinovyx-v1-staged-assembly-20261220` while the integration PR remains Draft.
- Build command: `npm ci && npm run build`.
- Start command: `npm start` (currently `node dist/server.js`).
- Node.js: `>=22.12.0`.
- Persistent audit disk: 1 GB mounted at `/data`; `AUDIT_DB_PATH=/data/audit.sqlite`.
- Private services are not reachable from the public internet and expose only a private-network hostname. A secure operator/browser access path must be designed before user-facing staging acceptance; do not convert this to a public web service merely to make it reachable.
- Runtime must remain a single application instance until persistent audit-store semantics, worker leadership/leases and multi-instance financial idempotency are explicitly validated.

Do not create a Render service or Blueprint, attach a disk, select a paid plan, configure environment variables, or deploy from this document. Before provisioning, review the exact service topology, region/data-residency implications, persistent disk requirements for `AUDIT_DB_PATH`, secret ownership, worker execution model, monthly cost and rollback plan. The API, delivery-deadline worker and dedicated financial worker must be confirmed to run with the intended process/role boundaries; the financial worker must continue using its separate least-privilege database identity.

A Render Blueprint was created and planned. The first plan was rejected because Render returned `need_payment_info`; after correcting an unsupported disk shutdown setting, the next plan was blocked by the workspace billing setup. No resource was applied. `autoSync` is disabled, so later Git pushes cannot silently provision infrastructure. The Blueprint declares the required runtime variables, generates independent 32-byte encryption/session keys through Render, and leaves database TLS material and OIDC values as dashboard-only manual secrets (`sync: false`). No environment secrets or bank details are recorded here.

## 4. Database migrations

The runtime does not automatically run migrations. An operator must review the target database identity and backup state, then run `npm run db:migrate:up` as a separate, manually authorized staging operation. Do not point this command at Production.

Migration 038 establishes the external-identity session-revocation boundary:

- Applying it revokes all pre-existing web sessions and marks their stored user generation as zero, which can never match a live generation even if a revoked flag is accidentally cleared; users must authenticate again after the migration.
- Every external-identity lifecycle status transition revokes all local sessions for that user in the same database transaction. Reactivation never restores an earlier session.
- Session creation and lifecycle transitions serialize using the lifecycle-row then user-row lock order. Each user has a monotonically increasing session-security generation; every external-identity transition advances it and invalidates all of that user's existing sessions. Sessions also store their specific identity lifecycle version, and both values are validated on reads and token refresh.
- Migration 038 is forward-only. Do not run a down migration or attempt to restore pre-migration session rows.
- The runtime database role must have EXECUTE on `public.lock_active_external_identity_lifecycle(uuid, text, text)` and `public.user_session_security_generation_matches(uuid, integer)`. The lifecycle-lock function performs the lifecycle-row then user-row lock sequence internally. Its internal helper `public.lock_user_session_security(uuid, uuid)` is deliberately not granted to the runtime role; it is callable only through the controlled `SECURITY DEFINER` boundary and the migration-owned trigger path. Migration 038 grants the two runtime functions conditionally when `infinyx_app` already exists; if the role is created later, the migration operator must grant them explicitly before authenticated traffic is enabled.

No migration is run by this code change. The database migration remains a separately authorized staging operation.

## 4A. PostgreSQL identity separation

The PostgreSQL identities have separate purposes and must not be interchanged:

- `rinovyx_app` is the current Neon LOGIN migration credential used only by the manually guarded Neon migration workflow through `RINOVYX_STAGING_DATABASE_URL`. It has Neon-admin-level privileges (including membership in `neon_superuser`) and is not safe as the application runtime identity.
- `infinyx_app` is the NOLOGIN, non-privileged application privilege-group role. The guarded Neon migration workflow now provisions it only if absent and verifies its attributes before applying migrations. The disposable PostgreSQL 17 rehearsal uses the same group-role profile.
- The application runtime must connect through a separate LOGIN role (proposed name `rinovyx_runtime`) that is a member of `infinyx_app` and has no SUPERUSER, CREATEROLE, CREATEDB or BYPASSRLS attributes. This runtime login and its separate secret are not yet provisioned.
- `rinovyx_migrator` is the isolated login role used by disposable CI rehearsal. It is not currently present on Neon staging and is not the identity used by the current guarded Neon workflow.
- Never use `RINOVYX_STAGING_DATABASE_URL` or the privileged `rinovyx_app` credential as the Render service's runtime `DATABASE_URL`.

The latest read-only audit found no applied migrations on the current Neon V1 staging branch and found only the privileged `rinovyx_app` role among the expected identities. The Neon migration workflow remains manually gated and has not been run. Provisioning a separate runtime login and storing its credential is a separate staging operation and must be completed before runtime acceptance.

## 5. Acceptance tests

- STG-01: incomplete staging configuration fails before listener startup.
- STG-02: public bind is accepted only with explicit Private Staging mode and authenticated API enabled.
- STG-03: Production remains loopback-only and authenticated API remains blocked.
- STG-04: Audit SQLite path is constrained to the persistent `/data` mount.
- STG-05: PostgreSQL TLS requires a CA and explicit DNS server identity.
- STG-06: OIDC issuer, public origin, and callback remain HTTPS and same-origin.
- STG-07: session, transaction, and rate-limit keys remain distinct 32-byte values.
- STG-08: PostgreSQL connectivity and required schema-table presence are checked before HTTP traffic is accepted.
- STG-09: migrations remain a separate manual operation.
- STG-10: shutdown drains HTTP before Core-owned PostgreSQL/SQLite resources close.

## 6. Explicit non-goals

No production configuration change, no automatic migration, no external payment operation, no provider activation, no real customer data, no marketing message dispatch, no agent activation, no deployment, and no release.

## 7. Provisioning checklist (not yet executed)

- [x] Define the Render Private Staging topology in `render.yaml` (Frankfurt private service, starter plan, 1 GB persistent `/data` disk).
- [x] Create the Render Blueprint with auto-sync disabled.
- [ ] Add/confirm billing information in the Render workspace and review the exact recurring cost shown by Render.
- [ ] Re-run the Blueprint plan and review its exact resource/cost diff before applying it.
- [ ] Apply the reviewed Blueprint after the Founder confirms the displayed cost and resource plan.
- [ ] Design a secure operator access path to the internal-only service before staging acceptance.
- [ ] Configure an independent staging PostgreSQL database and TLS trust material.
- [ ] Configure a dedicated OIDC staging realm/client and exact callback.
- [ ] Generate and store independent secrets in the platform secret manager; never place bank credentials in source control.
- [ ] Confirm one application instance and no production resource references.
- [ ] Validate deadline-worker and financial-worker startup, isolation, restart and duplicate-run behavior.
- [ ] Review backup/restore and incident response procedures.
- [ ] Obtain separate Founder authorization before provisioning/deployment.

 
## وضعیت اصلاح‌شده محیط — 2026-12-25

این بخش بر تمام یادداشت‌های قدیمی‌تر این سند که می‌گویند Neon staging خالی است یا migration اجرا نشده، مقدم است.

- Neon staging branch فعلی: `rinovyx-v1-staging-20261225` / `br-winter-queen-bglz74wu`، PostgreSQL 17، دیتابیس `rinovyx_test`.
- اجرای واقعی زنجیره migration روی همین Neon branch با GitHub Actions run `51714955686` موفق شده است؛ 183 migration یکتا در `public.pgmigrations` ثبت شده و اجرای مجدد بدون تغییر ledger تأیید شده است.
- بررسی مستقیم read-only پس از اجرا: 146 جدول عمومی؛ 119 جدول با RLS و FORCE RLS؛ 27 جدول فاقد RLS که نقش runtime گروهی `infinyx_app` هیچ مجوز مستقیم CRUD روی آن‌ها ندارد.
- `infinyx_app` یک گروه‌نقش NOLOGIN و بدون SUPERUSER/CREATEDB/CREATEROLE/BYPASSRLS است. `rinovyx_app` credential ورود مهاجرت و دارای اختیارات گسترده Neon است؛ فقط برای workflow مهاجرت و هرگز برای runtime مجاز است.
- هنوز login جداگانه `rinovyx_runtime` و secret مستقل runtime provision نشده‌اند؛ بنابراین برنامه backend هنوز نباید به این دیتابیس وصل شود.
- Neon Object Storage فعال و bucket `rinovyx-private-assets` خصوصی است، اما bucket خالی است و آزمون provider-backed PUT/HEAD/GET/DELETE و cleanup هنوز انجام نشده.
- Render اکنون یک سرویس `rinovyx-preview` از نوع static site دارد؛ آخرین deploy آن live و build/deploy موفق بوده است. این سرویس backend یا worker نیست. Blueprint خصوصی backend همچنان provision نشده و نیازمند بررسی هزینه/صورتحساب و مجوز جداگانه است.
- روی PR #365 و SHA `a3a83c83ac107bf5147f0d8d4101acfcf4fef327`، Neon migration، PostgreSQL 17 migration rehearsal، push CI، Browser E2E، Core Engine v1 و Authenticated Principal Security موفق‌اند. CI مربوط به pull_request نیز پس از بررسی نهایی موفق شد.
- این وضعیت به معنی production readiness نیست. Merge، production migration، real-money operations و provisioning هزینه‌دار همچنان جداگانه ممنوع/نیازمند مجوز صریح‌اند.



## Verified SECURITY DEFINER and runtime ACL audit — 2026-12-25

This snapshot supersedes older statements in this runbook that the dedicated runtime login is not provisioned. The following observations were obtained directly from the current Neon staging branch using read-only catalog queries:

- Project: `still-star-62000138`; branch: `br-winter-queen-bglz74wu`; database: `rinovyx_test`; PostgreSQL 17.
- `rinovyx_runtime` exists and can log in. It is not SUPERUSER, CREATEDB, CREATEROLE, REPLICATION, or BYPASSRLS.
- 194 public-schema functions are SECURITY DEFINER. All 194 have an explicit pinned `search_path`; none grants EXECUTE to PUBLIC.
- `rinovyx_runtime` can EXECUTE 100 of those functions. This count is an inventory, not a finding that all 100 are unsafe: several are narrow SECURITY DEFINER boundaries owned by dedicated executor roles and perform actor, tenant-context, token, or worker-identity checks. The runtime login is not a member of the dedicated platform finance, deposit-verifier, refund, wallet, review, product-image-cleanup, or Rina worker roles checked in this audit.
- The seller-referral registration function is called by the tenant-registration route and validates the referred owner’s active tenant membership; do not revoke it as an unused function.
- **Current correction:** migrations 198 and 199 are now applied on the dedicated Neon staging branch. A direct read-only privilege query confirmed `rinovyx_runtime`, `infinyx_app` and PUBLIC all have `EXECUTE=false` for `rinovyx_auto_confirm_expired_delivery_windows(integer)`. The applied seller-referral function also binds both owner and tenant to `app.user_id` and `app.tenant_id`. Migration 200 is a newer code-branch cleanup and remains unapplied.
- Historical note: when the earlier audit below was written, migration 198 was pending. That statement is superseded by the current read-only evidence in the banner above; no migration was applied by this documentation update.
- Code validation on commit `51aaecfc50eb447918b5c420e893f31fafd7a4f2` completed successfully for push CI, Browser E2E, PostgreSQL 17 migration rehearsal, PR CI, Core Engine v1, and authenticated-principal security tests. The current feature branch is two commits ahead of that code-validation commit; the comparison shows only this runbook file changed, so the code validation applies to the unchanged code, not to an untested code delta.
- No database privilege was changed by this audit. No merge, deployment, or paid resource was created.

The migration-198 acceptance condition is now satisfied on staging: the ledger and all three effective EXECUTE checks were verified read-only. Migration 200 remains a code-branch migration and is not applied.
