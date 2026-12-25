# RINOVYX Free Hosting Profile — 2026-12-26

## Decision

Use the existing Neon Free PostgreSQL project as the staging data plane and a Render Free **public web service** as the Node.js/Express application host. Keep the existing Render Static Site as the current preview until the web-service candidate passes its gates.

This is a staging/demo profile only. Render Free services can sleep after inactivity and have no persistent disk. They are not a production substitute for an always-on API or durable worker host.

## Verified connected resources

- Render workspace: `My Workspace`.
- Existing Render service: `rinovyx-preview`, type `static_site`, current deploy status `live`; auto-deploy is disabled.
- The existing static site is not the RINOVYX API server. No Render backend service was present during this inspection.
- Neon organization plan: `free`.
- Neon project: `rinovyx-test`, AWS Frankfurt (`aws-eu-central-1`).
- Staging branch: `rinovyx-v1-staging-20261225`, state `ready`.
- A read-only connection test using `rinovyx_runtime` to database `rinovyx_test` succeeded. The role was verified as LOGIN, INHERIT, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION and NOBYPASSRLS, with membership in `infinyx_app`.
- The runtime identity is distinct from the privileged migration identity `rinovyx_app`; never put the migration credential in the application host.

## Code prepared in this branch

1. Added `PostgresAuditPersistence`, implementing the existing host-only append-only Audit port on PostgreSQL. It preserves event validation, unique event IDs, idempotent retry reconciliation, durable read-back confirmation, and fail-closed error classification.
2. Added forward-only migration 192 for `rinovyx_protected_operation_audit_events`. The table has forced RLS and the application privilege group receives SELECT/INSERT only; UPDATE, DELETE and TRUNCATE are not granted.
3. The Core composition root now accepts a host-owned Audit adapter. The authenticated server can use PostgreSQL Audit; local and persistent-disk Private Staging retain SQLite.
4. Added a guarded `free-staging` configuration mode. It requires authenticated API, TLS with explicit CA/server name, PostgreSQL Audit and disabled in-process delivery-deadline worker.
5. The deadline worker is omitted only when its explicit configuration flag is false. It is false in the free-host blueprint because a sleep-capable web process cannot guarantee scheduled execution.
6. Added PostgreSQL integration tests for append/read, idempotent retry, conflicting event IDs, payload rejection, forced RLS and append-only application privileges.

## Render blueprint candidate

`render.yaml` describes `rinovyx-free-staging` as a Frankfurt Render Free web service, with auto-deploy disabled, `/health` health checks, no persistent disk, and no paid private service or worker. It is a blueprint definition only; it has **not** been provisioned or deployed.

Required secret/configuration values must be supplied through the Render environment securely:

- `DATABASE_URL`: Neon staging URL using `rinovyx_runtime`, never `rinovyx_app`.
- `DATABASE_SSL_CA` and `DATABASE_SSL_SERVERNAME`: verified Neon TLS trust material and hostname.
- OIDC issuer, client ID/secret, callback URI, public origin, API audience and MFA policy values.
- `RINOVYX_REAL_MONEY_ENABLED`: explicit runtime kill-switch; it must remain unset/false until the founder's separate activation approval and all release gates pass. Both buyer deposit-instructions and buyer deposit-declaration APIs return 503 before database access unless this value is exactly `true`.
- `RINOVYX_DEPOSIT_DESTINATION_ACCOUNT_REF`: internal accounting alias for the platform's 7% manual bank-transfer deposit; never expose it to the browser.
- `RINOVYX_DEPOSIT_ACCOUNT_HOLDER_NAME`: exact account-holder display name.
- At least one of `RINOVYX_DEPOSIT_CARD_NUMBER` or `RINOVYX_DEPOSIT_IBAN`; both are optional individually, but the application fails closed unless one valid destination is configured.

The deposit-destination variables are deliberately omitted from `render.yaml`; the blueprint keeps `RINOVYX_REAL_MONEY_ENABLED=false`. Do not add account destinations until the separate financial activation approval is granted. If approved later, enter exact values only through the runtime secret manager/dashboard, never in Git, documentation, chat, fixtures, logs or database records.

**Payment model clarification:** V1 supports a real buyer-to-RINOVYX 7% bank/card transfer with manual recipient-side verification. It does not currently implement an online payment gateway, PSP API, bank feed or automatic transfer verification. A buyer declaration or transfer reference is not proof of receipt. The authorized finance reviewer must verify actual receipt before recording `deposit_verified`. The remaining 93% is paid directly by the buyer to the seller and never enters RINOVYX custody.

The service will use only its auto-assigned `onrender.com` hostname for staging; that address will exist only after the service is provisioned. The custom domain `rinovyx.ir`, wildcard domains and registrar/DNS changes are deliberately excluded. Set `PUBLIC_ORIGIN` to the final Render-assigned origin and `OIDC_REDIRECT_URI` to that same origin with the verified callback path `/auth/callback` before login can be tested.

## Explicitly not done

- No Render service was created, no billing/workspace plan was changed, and no deployment was triggered.
- No Neon Function or Function Trigger was created or deployed.
- Neon staging has **195 unique migration entries**; the latest applied migration is `199_rinovyx_bind_seller_referral_to_authenticated_context`. A fresh read-only ledger query confirmed migrations 198 and 199 are applied. Direct ACL checks confirmed the two-hour cross-tenant deadline worker is not executable by `rinovyx_runtime`, `infinyx_app` or PUBLIC. Migration 200, which removes obsolete deadline fields from the buyer status function, is present in the current code branch but is not yet applied. Do not describe staging as empty or pending its initial migration.
- No production resource, real-money path, seller balance, or financial ledger was changed.

## Current staging blockers verified on 2026-12-26

- **Backend:** Render still contains only the static preview service. No Node.js web service has been provisioned and no backend environment variables are installed.
- **OIDC:** issuer, client credentials, public origin, callback and MFA policy values remain manual secrets. Until a provider is configured and the callback is verified, authenticated login cannot be accepted.
- **Phone verification:** no phone-OTP delivery provider is wired into the runtime. OTP HMAC secrets are intentionally not provisioned in the blueprint until a provider adapter is implemented and approved; the OTP endpoint therefore fails closed and seller contract acceptance cannot complete through that path.
- **Runtime database ACL:** Neon currently has migrations through 199. The `rinovyx_runtime` role still lacks the required effective grants on the OIDC/session tables; migration 201 is pending review in PR #369.
- **Pending migrations:** migrations 200–203 are not applied to Neon. PRs #370 and #371 contain pending policy and refund-ledger changes; do not treat them as deployed.
- **Product images:** the private Object Storage bucket is configured but `RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED=false` and no storage credential is installed. Upload remains intentionally disabled.
- **Financial operations:** real-money collection is explicitly disabled, no RINOVYX receiving destination is configured, and no real deposit should be requested.
- **Scheduled processing:** the two-hour delivery deadline worker remains disabled for the initial pilot; enable only after a separately authenticated scheduler is implemented and tested.

These are explicit fail-closed gates, not evidence that the staging service is ready. They must be cleared and tested before any pilot that depends on the corresponding capability.

## Remaining acceptance gates

1. Exact-head CI, TypeScript build, migration rehearsal on disposable PostgreSQL 17 and PostgreSQL Audit integration tests must pass.
2. Review migration 192 and the PostgreSQL Audit implementation, including failure/reconciliation behavior and effective runtime privileges.
3. Apply the full pending migration chain to the dedicated Neon staging branch only through the guarded migration workflow after review.
4. Populate Render secrets securely, register the OIDC callback, and verify that the configured database URL authenticates as `rinovyx_runtime`.
5. Only after explicit deployment authorization, provision and deploy the Render Free staging web service, then test health, OIDC login, seller API, PostgreSQL persistence, restart/cold-start behavior and browser flows.
6. Before enabling real-money collection, configure the verified RINOVYX-owned receiving destination, complete legal/accounting and independent security acceptance, validate the manual payment-review and lawful refund/reversal path, and run controlled staging acceptance. No buyer should be instructed to transfer funds until the account instructions are present and independently verified.
7. Replace the disabled delivery-deadline worker with a separately authenticated, tested Neon Function Trigger before relying on scheduled delivery-window processing. Other scheduled workers require the same explicit scheduling review.

The free profile is not accepted as production-ready. It is a cost-constrained staging path that preserves the current Express application and moves the non-ephemeral Audit record store into PostgreSQL.

## Private product-image storage

Neon Object Storage is already enabled on both the staging branch and the project's main branch. Both expose the existing `rinovyx-private-assets` bucket with access level `private`; no new bucket was created. The staging endpoint is in the same Frankfurt region as the database.

Neon's current Free plan includes 5 GB of Object Storage per project. Public network transfer is 5 GB per project per month and is shared by Postgres, Object Storage and Functions. This is a useful zero-monthly-cost staging allowance, not unlimited image hosting.

The Render blueprint contains only the non-secret staging endpoint, bucket name and region. `RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED` is explicitly `false`, and no storage credential is configured. Product-image upload therefore remains fail-closed. Do not set the confirmation flag to true until a branch-scoped `storage:read` + `storage:write` credential is installed securely and the full provider PUT/HEAD/GET/DELETE flow plus durable orphan-cleanup worker has passed staging verification. The existing private bucket access level was verified read-only; that does not replace the remaining operational tests.
