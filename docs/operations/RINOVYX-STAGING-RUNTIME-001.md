# RINOVYX Private Staging Runtime — R0.1

- ID: RINOVYX-STAGING-RUNTIME-001
- Status: IMPLEMENTATION CANDIDATE — PRIVATE STAGING NOT PROVISIONED
- Approval boundary: code and test changes only
- Runtime environment: `RINOVYX_DEPLOYMENT_ENV=private-staging`
- Node environment: `NODE_ENV=staging`
- Hosting provider: Render (selected)
- Region: Frankfurt, Germany (selected)
- Cost posture: free-first; no paid resource is authorized
- Dedicated private-staging service: NOT PROVISIONED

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
- `PORT` is supplied by Render; otherwise the runtime default is 3000.

The runtime checks required values and rejects incomplete configuration before opening the listener. PostgreSQL TLS certificate and server identity are validated by the PostgreSQL pool configuration builder. Before the listener opens, startup also checks the presence of the complete identity, seller, marketing, settlement, suspension, dispute, adjustment and platform-finance table inventory. This is a presence check only; it does not prove grants, RLS policies, schema equivalence, backup readiness or production data correctness.

## 3. Render deployment decision and free-tier constraints

Render is the selected managed hosting provider and Frankfurt is the selected region. The workspace already contains demo/preview services, but none is approved as the dedicated Private Staging environment. Do not treat a service name containing “private” as proof of network or application privacy. Existing demo services must remain synthetic-data-only until access controls are independently verified.

### Candidate service configuration (not provisioned by this document)

- Service type: Web Service for the externally tested app; use a Private Service only for internal-only components that do not need a public URL.
- Region: Frankfurt, Germany.
- Source: this repository and a separately approved staging branch.
- Build command: `npm ci && npm run build`.
- Start command: `npm start`.
- Health-check path: `/health`.
- Replicas: exactly one while SQLite audit storage is used.
- Runtime variables: configure in Render's secret/environment settings; never commit secrets.
- `PORT`: use Render's injected port.
- Bind address: `0.0.0.0` only in the explicit Private Staging mode with authenticated API enabled.

### Free-first constraint

Render Free Web Services are suitable for synthetic demos, but they are not durable staging infrastructure:

- Free web services spin down after 15 minutes without inbound traffic and take about a minute to wake.
- Their filesystem is ephemeral. Local SQLite databases and uploaded files are lost on restart, redeploy or spin-down.
- Free web services cannot attach persistent disks.
- Free Render Postgres expires after 30 days and does not support backups.

Therefore the current `AUDIT_DB_PATH=/data/audit.sqlite` requirement cannot be met safely on a Free Web Service. A persistent disk requires a paid service. Do not attach one, upgrade a plan, create a database or incur cost without separate Founder approval.

The no-cost path remains local/synthetic testing until one of these is approved:
1. a paid Render service with a persistent disk and verified backup/restore; or
2. a redesigned durable audit-store implementation backed by a separately approved database/storage service, with migration, RLS, backup and recovery evidence.

References:
- [Render free-instance limitations](https://render.com/docs/free)
- [Render persistent disks](https://render.com/docs/disks)
- [Render regions](https://render.com/docs/regions)
- [Render web services and public reachability](https://render.com/docs/web-services)

### Before any deployment

An operator must separately:

1. Create a dedicated Render service/environment for Private Staging, distinct from existing demo/preview services.
2. Confirm the selected region is Frankfurt; Render does not support changing an existing service's region in place.
3. Confirm whether the service must be public or internal-only. A public Web Service has an `onrender.com` URL; require application authentication and a restrictive network allowlist before exposing sensitive test workflows.
4. Resolve durable audit storage. Do not write SQLite audit data to a Free Web Service filesystem.
5. Set exactly one application replica while SQLite Audit persistence is in use.
6. Configure all required variables in Render's secret/environment settings.
7. Use a dedicated staging-only PostgreSQL database and dedicated OIDC client/realm. Never reuse production credentials, databases, issuers, encryption keys or customer data.
8. Configure the OIDC redirect URI to exactly match `PUBLIC_ORIGIN` plus `/auth/callback`.
9. Confirm PostgreSQL CA and DNS server name match the database provider's TLS certificate.
10. Verify access control, logs, health checks, backups and restore behavior before any test data beyond synthetic fixtures is introduced.

No dedicated staging service, persistent disk, database, secret, DNS, domain or deployment is created by this document.

## 4. Database migrations

The runtime does not automatically run migrations. An operator must review the target database identity and backup state, then run `npm run db:migrate:up` as a separate, manually authorized staging operation. Do not point this command at Production.

Migration 038 establishes the external-identity session-revocation boundary:

- Applying it revokes all pre-existing web sessions and marks their stored user generation as zero, which can never match a live generation even if a revoked flag is accidentally cleared; users must authenticate again after the migration.
- Every external-identity lifecycle status transition revokes all local sessions for that user in the same database transaction. Reactivation never restores an earlier session.
- Session creation and lifecycle transitions serialize using the lifecycle-row then user-row lock order. Each user has a monotonically increasing session-security generation; every external-identity transition advances it and invalidates all of that user's existing sessions. Sessions also store their specific identity lifecycle version, and both values are validated on reads and token refresh.
- Migration 038 is forward-only. Do not run a down migration or attempt to restore pre-migration session rows.
- The runtime database role must have EXECUTE on `public.lock_active_external_identity_lifecycle(uuid, text, text)` and `public.user_session_security_generation_matches(uuid, integer)`. The lifecycle-lock function performs the lifecycle-row then user-row lock sequence internally. Its internal helper `public.lock_user_session_security(uuid, uuid)` is deliberately not granted to the runtime role; it is callable only through the controlled `SECURITY DEFINER` boundary and the migration-owned trigger path. Migration 038 grants the two runtime functions conditionally when `infinyx_app` already exists; if the role is created later, the migration operator must grant them explicitly before authenticated traffic is enabled.

No migration is run by this code change. The database migration remains a separately authorized staging operation.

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

- [ ] Create isolated Render staging service/environment in Frankfurt.
- [ ] Obtain Founder approval and attach a persistent disk at `/data` only if the paid path is selected.
- [ ] Configure independent staging PostgreSQL and TLS trust material.
- [ ] Configure independent OIDC staging realm/client and callback.
- [ ] Generate and store independent secrets in the platform secret manager.
- [ ] Confirm one replica, restrictive network access, application authentication and no production resource references.
- [ ] Review backup/restore and incident response procedures.
- [ ] Obtain separate Founder authorization before provisioning/deployment.
