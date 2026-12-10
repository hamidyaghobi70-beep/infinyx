# RINOVYX Private Staging Runtime — R0.1

- ID: RINOVYX-STAGING-RUNTIME-001
- Status: IMPLEMENTATION CANDIDATE — PRIVATE STAGING NOT PROVISIONED
- Approval boundary: code and test changes only
- Runtime environment: `RINOVYX_DEPLOYMENT_ENV=private-staging`
- Node environment: `NODE_ENV=staging`
- Hosting provider, region and acceptable cost: PENDING FOUNDER DECISION; no provider is selected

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
- `DATABASE_URL` for the API's dedicated staging-only PostgreSQL login (member of `infinyx_app`).
- `RINOVYX_WORKER_DATABASE_URL` for a separate staging-only worker login (member of `infinyx_rinovyx_worker`, not `infinyx_app`); it must have no direct table grants, SUPERUSER or BYPASSRLS. Keep this credential separate from the API database URL.
- `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_REDIRECT_URI`, `PUBLIC_ORIGIN`, and `API_AUDIENCE` for a dedicated staging OIDC realm/client.
- `SESSION_ENCRYPTION_KEY_BASE64`, `TRANSACTION_ENCRYPTION_KEY_BASE64`, and `RATE_LIMIT_HASH_KEY_BASE64`: three independent canonical Base64 encodings of 32 random bytes.
- `PORT` may be supplied by Railway; otherwise the runtime default is 3000.

The runtime checks required values and rejects incomplete configuration before opening the listener. PostgreSQL TLS certificate and server identity are validated by the PostgreSQL pool configuration builder. Before the listener opens, startup also checks the presence of the complete identity, seller, marketing, settlement, suspension, dispute, adjustment and platform-finance table inventory. This is a presence check only; it does not prove grants, RLS policies, schema equivalence, backup readiness or production data correctness.

## 3. Illustrative Railway settings only — provider not selected

Railway is mentioned here only as an earlier technical example. It has not been selected, approved, purchased or provisioned. Render, Railway and other managed providers remain unevaluated alternatives; do not create an account, project, service, volume or paid resource from this example. After Founder selects a provider, replace this section with that provider's verified deployment configuration. For reference only, Railway's legacy `railway.toml` / `railway.json` Config-as-Code mechanism is deprecated; see [Railway Infrastructure as Code](https://docs.railway.com/infrastructure-as-code/reference).

Required service settings:

- Source: this repository and the approved staging branch.
- Build command: `npm ci && npm run build`.
- Start command: `npm start`.
- Health-check path: `/health`.
- Application replicas: exactly one.
- Persistent volume mount: `/data`.
- Service variables: set the required environment values in Railway's secret/environment settings; never commit secrets.

Before any deployment, an operator must separately:

1. Create a dedicated Railway project/environment and service for Private Staging.
2. Attach a persistent volume mounted at `/data`.
3. Set `AUDIT_DB_PATH=/data/audit.sqlite`.
4. Set exactly one application replica. SQLite Audit persistence is a single-process, single-writer store and is not suitable for multiple replicas or ephemeral storage.
5. Configure all required variables in the Railway secret/environment settings.
6. Use a dedicated PostgreSQL database and a dedicated OIDC client/realm. They must not reuse production credentials, database, issuer client, encryption keys, or customer data.
7. Configure the OIDC redirect URI to exactly match `PUBLIC_ORIGIN` plus `/auth/callback`.
8. Confirm the PostgreSQL CA and DNS server name match the database provider's TLS certificate.

No Railway project, service, volume, secret, database, DNS, domain, or deployment is created by this code change.

## 4. Database migrations

The runtime does not automatically run migrations. An operator must review the target database identity and backup state, then run `npm run db:migrate:up` as a separate, manually authorized staging operation. Do not point this command at Production.

Migration 038 establishes the external-identity session-revocation boundary:

- Applying it revokes all pre-existing web sessions and marks their stored user generation as zero, which can never match a live generation even if a revoked flag is accidentally cleared; users must authenticate again after the migration.
- Every external-identity lifecycle status transition revokes all local sessions for that user in the same database transaction. Reactivation never restores an earlier session.
- Session creation and lifecycle transitions serialize using the lifecycle-row then user-row lock order. Each user has a monotonically increasing session-security generation; every external-identity transition advances it and invalidates all of that user's existing sessions. Sessions also store their specific identity lifecycle version, and both values are validated on reads and token refresh.
- Migration 038 is forward-only. Do not run a down migration or attempt to restore pre-migration session rows.
- The runtime database role must have EXECUTE on `public.lock_active_external_identity_lifecycle(uuid, text, text)` and `public.user_session_security_generation_matches(uuid, integer)`. The lifecycle-lock function performs the lifecycle-row then user-row lock sequence internally. Its internal helper `public.lock_user_session_security(uuid, uuid)` is deliberately not granted to the runtime role; it is callable only through the controlled `SECURITY DEFINER` boundary and the migration-owned trigger path. Migration 038 grants the two runtime functions conditionally when `infinyx_app` already exists; if the role is created later, the migration operator must grant them explicitly before authenticated traffic is enabled.

No migration is run by this code change. The database migration remains a separately authorized staging operation.

Migrations 040 and 041 add the non-login `infinyx_rinovyx_worker` group and grant it only the four narrowly scoped settlement/suspension worker functions. The API role `infinyx_app` receives no EXECUTE permission on those cross-tenant functions. Provision a separate LOGIN role for the scheduled worker, grant membership in `infinyx_rinovyx_worker` only, and store its connection string as `RINOVYX_WORKER_DATABASE_URL`. The worker uses this credential and does not run inside the API process.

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

- [ ] Create isolated Railway staging service/environment.
- [ ] Attach persistent volume at `/data`.
- [ ] Configure independent staging PostgreSQL and TLS trust material.
- [ ] Configure independent OIDC staging realm/client and callback.
- [ ] Generate and store independent secrets in the platform secret manager.
- [ ] Confirm one replica and no production resource references.
- [ ] Review backup/restore and incident response procedures.
- [ ] Provision a dedicated worker login role with membership in `infinyx_rinovyx_worker` only; verify no direct table grants, `infinyx_app` membership, SUPERUSER or BYPASSRLS.
- [ ] Store `RINOVYX_WORKER_DATABASE_URL` as a separate secret and configure the one-shot worker command `npm run rinovyx:suspension:run` in a scheduler at one-minute intervals.
- [ ] Keep the scheduler disabled until separately authorized by the Founder; verify alerting and retry behavior before activation.
- [ ] Obtain separate Founder authorization before provisioning/deployment.
