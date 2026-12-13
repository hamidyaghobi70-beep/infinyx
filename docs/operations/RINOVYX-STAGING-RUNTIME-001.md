# RINOVYX Private Staging Runtime — R0.1

- ID: RINOVYX-STAGING-RUNTIME-001
- Status: IMPLEMENTATION CANDIDATE — PRIVATE STAGING NOT PROVISIONED
- Approval boundary: code and test changes only
- Runtime environment: `RINOVYX_DEPLOYMENT_ENV=private-staging`
- Node environment: `NODE_ENV=staging`
- Hosting provider: Render (Founder-selected target; service not provisioned)
- Target region: Frankfurt, Germany (Founder-selected target)
- Budget gate: no paid service, persistent disk or deployment without separate Founder approval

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
- `OIDC_MFA_REQUIRED_ACR` and `OIDC_MFA_REQUIRED_AMR` must match the MFA assurance values emitted by the configured identity provider; `OIDC_MFA_MAX_AGE_SECONDS` defaults to 300 and is bounded to 30–900 seconds.
- `SESSION_ENCRYPTION_KEY_BASE64`, `TRANSACTION_ENCRYPTION_KEY_BASE64`, and `RATE_LIMIT_HASH_KEY_BASE64`: three independent canonical Base64 encodings of 32 random bytes.
- `RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY`: an additional independent canonical Base64 encoding of 32 random bytes; required before accepting or decrypting storefront buyer-contact PII. Keep it in the platform secret manager and follow the key-operations runbook for ownership, backup and recovery.
- Render supplies `PORT` to the web service (default 10000); the application must use that value. Local development continues to default to port 3000.

The runtime checks required values and rejects incomplete configuration before opening the listener. PostgreSQL TLS certificate and server identity are validated by the PostgreSQL pool configuration builder. Before the listener opens, startup also checks the presence of the complete identity, seller, marketing, settlement, suspension, dispute, adjustment and platform-finance table inventory. This is a presence check only; it does not prove grants, RLS policies, schema equivalence, backup readiness or production data correctness.

## 3. Render deployment boundary — selected target, not provisioned

Render in Frankfurt, Germany is the Founder-selected hosting target for a future private staging environment. This is a target decision only: no Render project, web service, persistent disk, database, domain, environment group, paid resource or deployment is created by this PR.

Verified Render constraints relevant to this runtime:

- Render web services must bind to `0.0.0.0` and listen on the supplied `PORT` environment variable. Render's documented default is `10000`; the application's local default remains `3000`.
- Frankfurt is an available Render region for services and datastores.
- A persistent disk can be attached to a paid web service, private service or background worker. Free services cannot use a persistent disk.
- Only data written under the configured disk mount path persists. `/data` is the intended mount path for this runtime's SQLite audit file.
- A service with a persistent disk is limited to one instance and does not support zero-downtime deploys. This is acceptable only for isolated private acceptance testing, not a production availability claim.
- Render web services can use an HTTP health-check path such as `/health`; private services support TCP health checks only.
- The current staging contract requires `AUDIT_DB_PATH=/data/audit.sqlite`. Because that file must persist and Render disks require a paid service, this staging design is **not free-tier deployable as written**. Keep free-first development local. A Render staging deployment requires either explicit approval for the paid disk-backed service or a separately reviewed change to a durable audit-storage backend.

Illustrative Render service settings after separate approval:

- Runtime: Node.js.
- Build command: `npm ci && npm run build`.
- Start command: `npm start`.
- Health-check path: `/health` (web service).
- Region: Frankfurt, Germany.
- Host/port: `0.0.0.0:$PORT`.
- Persistent disk mount: `/data`, with exactly one service instance.
- Environment variables and secrets are configured in Render's secret/environment settings, never committed to Git.

Official references:
- [Render regions](https://render.com/docs/regions)
- [Render web services and port binding](https://render.com/docs/web-services)
- [Render persistent disks and limitations](https://render.com/docs/disks)
- [Render health checks](https://render.com/docs/health-checks)

Cloudflare and Railway are not part of the selected hosting plan. No external provider resource is to be created or activated by this documentation change.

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

- [ ] Confirm a durable audit-storage design and the cost of the required Render persistent disk; do not assume the current SQLite design fits the free tier.
- [ ] Obtain separate Founder approval for any paid Render service, disk or database.
- [ ] If approved, create the isolated Render service in Frankfurt, Germany.
- [ ] Attach a persistent disk at `/data` and keep exactly one instance.
- [ ] Configure independent staging PostgreSQL and verified TLS trust material.
- [ ] Configure an independent staging OIDC realm/client and exact callback URI.
- [ ] Generate and store independent secrets, including the buyer-contact key, in Render's secret manager.
- [ ] Confirm no production database, identity provider, secret or customer data is referenced.
- [ ] Review backup/restore, disk snapshot limitations and incident response procedures.
- [ ] Obtain separate Founder authorization before provisioning or deployment.
