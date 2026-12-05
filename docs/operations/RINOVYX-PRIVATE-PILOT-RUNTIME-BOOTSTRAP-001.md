# RINOVYX — Private Pilot Runtime Bootstrap

- Document ID: RINOVYX-PRIVATE-PILOT-RUNTIME-BOOTSTRAP-001
- Status: IMPLEMENTATION IN DRAFT BRANCH / NOT MERGE- OR RELEASE-APPROVED
- Repository: `hamidyaghobi70-beep/infinyx`
- Follow-up branch: `feat/rinovyx-private-pilot-runtime-bootstrap`
- Parent implementation: PR #143, `feature/security-foundation-v1-integrated`
- Purpose: provide an explicit, fail-closed runtime path for the authenticated manual seller MVP without changing the default Core runtime.

## 1. Runtime modes

The server supports two explicit modes:

| Mode | Selection | Behavior |
|---|---|---|
| Existing Core/API | `RINOVYX_RUNTIME_MODE` omitted or `core` | Preserves the current private Core/API application and does not mount authenticated seller routes. |
| Authenticated private pilot | `RINOVYX_RUNTIME_MODE=private-pilot` | Builds the RINOVYX seller API behind the OIDC BFF, PostgreSQL session authentication, CSRF validation, shared PostgreSQL rate limiting, tenant authorization and RLS. |

There is no automatic fallback from a malformed `private-pilot` configuration to Core mode. Missing or invalid settings fail startup before the HTTP listener is created.

## 2. Required configuration

### Existing process and Core settings

- `NODE_ENV`
- `HOST`
- `PORT`
- `AUDIT_DB_PATH` (absolute path)

Private-pilot mode requires `HOST` to be `127.0.0.1`, `::1` or `localhost` in every environment. Production Core mode is also restricted to loopback. Public exposure through a reverse proxy is a separate infrastructure and Founder release decision.

### PostgreSQL

Use the existing pool configuration:

- `DATABASE_URL`
- `DATABASE_SSL=require` outside local development/test
- `DATABASE_SSL_CA`
- `DATABASE_SSL_SERVERNAME`
- Optional bounded pool settings: `DATABASE_POOL_MAX`, `DATABASE_CONNECTION_TIMEOUT_MS`, `DATABASE_IDLE_TIMEOUT_MS`, `DATABASE_STATEMENT_TIMEOUT_MS`

The bootstrap performs `SELECT 1` and verifies the required identity, session, audit, rate-limit and seller tables before listening. This is a presence check only; it does not prove grants, schema equivalence or data correctness. It does not apply migrations. Migration execution must use a separately controlled migration role; the application runtime must use a least-privilege role with only the required grants.

### OIDC provider and public origin

- `RINOVYX_OIDC_ISSUER`
- `RINOVYX_OIDC_CLIENT_ID`
- `RINOVYX_OIDC_CLIENT_SECRET`
- `RINOVYX_OIDC_REDIRECT_URI`
- `RINOVYX_PUBLIC_ORIGIN`
- `RINOVYX_API_AUDIENCE`

The issuer, public origin and callback must satisfy the existing strict HTTPS OIDC contract. The callback path is exactly `/auth/callback` and must share the public-origin host.

### Cryptographic keys

- `RINOVYX_SESSION_ENCRYPTION_KEY_BASE64`
- `RINOVYX_TRANSACTION_ENCRYPTION_KEY_BASE64`
- `RINOVYX_RATE_LIMIT_HASH_KEY_BASE64`

Each value must be canonical standard Base64 encoding of exactly 32 random bytes. The three keys are independent; they must not be reused for each other or copied into source control. The rate-limit key must be shared consistently by all instances if multi-instance deployment is ever approved. Provisioning and rotation belong in an approved secret manager.

## 3. Startup and shutdown behavior

1. Parse the existing Core configuration and the selected RINOVYX runtime mode.
2. In private-pilot mode, create the PostgreSQL pool and verify database reachability.
3. Discover and validate the configured OIDC provider before opening the HTTP listener.
4. Compose the authenticated RINOVYX app and all seller routes.
5. Register PostgreSQL pool closure in the Core lifecycle so normal shutdown and startup rollback close the pool.
6. Start the existing bounded HTTP runtime.

The bootstrap does not listen on a public interface, create cloud resources, provision identity-provider clients, generate persistent secrets, or run database migrations.

## 4. Current product scope behind this runtime

The private manual workflow is:

**Store onboarding → Product → Lead/Customer → internal Follow-up → manual Order → read-only dashboard/reporting.**

No autonomous customer messaging, AI provider calls, Instagram scraping, payment processing, commission calculation, refunds or payouts are enabled by this bootstrap. Those remain separate product, privacy, provider and commercial decisions.

## 5. Required verification before a controlled private pilot

- Exact-head push and pull-request CI, including Node platform matrix, PostgreSQL RLS integration, Keycloak/BFF/PostgreSQL interoperability, dependency audit and browser E2E.
- Migration rehearsal against a disposable PostgreSQL instance and a least-privilege application role.
- A real staging rehearsal using approved OIDC configuration and managed secrets.
- Browser sign-in, workspace selection, seller CRUD/lifecycle journey, CSRF, tenant isolation, dashboard reconciliation, logout and session revocation.
- Backup/restore, monitoring, log redaction, privacy/retention, support and incident-response review.
- Independent security review and a separate Founder decision on the exact immutable candidate SHA.

## 6. Governance

This document and its implementation are a draft follow-up. PR #143 and this follow-up remain unmerged until review. No merge, public deployment, release, domain/DNS change, hosting purchase, provider provisioning, real customer-data processing or production activation is authorized by this implementation.
