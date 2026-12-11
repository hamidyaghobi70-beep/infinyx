# Meta OAuth transaction and provider persistence contract

This contract describes the implemented PostgreSQL persistence and authenticated
Instagram Business Login integration in INFINYX. It does not authorize a live
Meta connection, deployment, or database migration.

## Implemented behavior

- The Instagram OAuth start and callback routes are composed under the
  authenticated API at `/api/integrations/meta`. They are mounted only when
  the host supplies the complete `metaInstagramOAuth` configuration.
- The host mounts the RINOVYX router through the authenticated API app, so the
  existing session authentication and CSRF boundary run before the route
  handlers.
- Start requires an authenticated principal, a session-binding digest, a
  tenant selector, and the `integration.manage` tenant permission.
- The server creates a one-time OAuth state, persists only its SHA-256 digest,
  and seals the state/tenant/user/session binding in a short-lived,
  HttpOnly, Secure, SameSite=Lax cookie scoped to the callback path.
- Callback requires the same authenticated user and session binding, validates
  the cookie and state, and atomically consumes the transaction before
  exchanging the authorization code.
- The provider access token is encrypted before persistence. The raw token,
  authorization code, and provider response are not stored in the OAuth
  transaction table.
- Tenant-scoped repository operations run inside the existing authorized
  tenant transaction and use explicit tenant predicates in addition to RLS.
- Token refresh validation and compare-and-swap rotation primitives exist.
  The provider request is made outside the database transaction; persistence
  only succeeds when the prior ciphertext and token timestamps still match.

## Persistence invariants

The OAuth transaction repository stores only the SHA-256 state digest,
provider, tenant ID, initiating user ID, exact HTTPS redirect URI, expiry,
and consumption timestamp.

Consume is a single conditional database update matching all of:
state digest, provider, tenant ID, initiating user ID, unconsumed status, and
unexpired status. A callback is rejected when no row is returned. Concurrent
callbacks cannot both consume the same transaction.

Provider credentials are stored encrypted and keyed by tenant, provider, and
provider account ID. Refresh rotation uses compare-and-swap against the exact
previous encrypted token and timestamps so a stale worker cannot overwrite a
newer credential.

## Migration prerequisites and execution boundary

The feature migrations are:

- `056_rinovyx_meta_oauth_transactions.cjs`
- `057_rinovyx_meta_provider_connections.cjs`

They are not standalone migrations. They depend on the pre-existing
`tenants` table and the `infinyx_app` database role/grants established by
the repository's earlier schema and security migrations. The standard
`db:migrate:up` command applies the full ordered migration chain; it does not
select only migrations 056 and 057.

Do not run the standard migration command against an empty database under an
authorization limited to the Meta feature migrations. Before any execution,
the target must have the required baseline schema and roles, or a separately
reviewed, explicit authorization must cover creating the full schema in that
non-production database. No production database may be targeted by this
development task.

## Not implemented / not enabled

- There is no durable automatic refresh scheduler or narrowly privileged
  refresh worker. Token refresh is not automatic.
- No Meta live account connection, publishing, messaging, advertising spend,
  or automated outreach is enabled by this code.
- Meta App Review, deployment secrets, database migration execution, and
  deployment remain separate release gates.

## Operational safety

- Never place database URLs, passwords, Meta app secrets, encryption keys, or
  access tokens in source control, logs, pull request comments, or chat.
- If a credential is exposed, rotate it in the provider dashboard and update
  only the intended service configuration through a secure secret channel.
- Use the database internal URL only from a Render service in the same
  workspace and region. External clients require the external URL and the
  database's per-instance IP allow list.
- A database connectivity check does not imply schema readiness. The
  application readiness check separately requires the complete RINOVYX schema,
  functions, and restricted database roles.

## Validation and release status

Repository unit tests, typecheck, and migration syntax checks are CI concerns.
A successful CI run does not prove that migrations were executed, a live Meta
account was connected, or production deployment is safe.

No migration, live Meta connection, merge, release, or deployment is performed
by this feature branch.
