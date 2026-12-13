# INFINYX Production Readiness Gates

**Status: NOT PRODUCTION-READY — PRIVATE VALIDATION ONLY**

This document is an evidence-based release gate, not a declaration that production has been approved. A green CI run proves only the checks actually executed against the tested commit and test environment.

## Current deployment boundary

The default Core/API runtime remains unchanged and does not activate the authenticated API.

A private opt-in runtime path is implemented through
`RINOVYX_AUTHENTICATED_API_ENABLED=true`. It composes the OIDC BFF,
PostgreSQL-backed sessions, CSRF protection, shared PostgreSQL rate
limiting and the authenticated tenant router into the existing Express
application.

This path is restricted to loopback private development/test execution.
It is rejected in production mode and remains disabled by default.
The runtime uses one HTTP listener, verifies database connectivity before
accepting traffic, registers the PostgreSQL pool for Core lifecycle
cleanup, and does not apply migrations automatically.

The implementation has been verified with disposable PostgreSQL and
Keycloak CI infrastructure. This is repository-level private integration
evidence only; it does not establish a separately provisioned Private
Staging environment or production deployment.

No production identity provider, production database, external secret
manager, staging account/project, DNS, TLS ingress, deployment target,
backup service, or monitoring account is provisioned.

Until the separate staging and release gates below are satisfied:

- Keep the authenticated runtime opt-in disabled by default.
- Do not expose the process through a public reverse proxy or public ingress.
- Do not use real customer data or sensitive workloads.
- Do not treat `/health` as readiness, authentication, or security evidence.
- Do not use CI Keycloak/PostgreSQL credentials or disposable services as production configuration.
- Do not infer production readiness from green CI or successful private integration tests.

The production host configuration remains loopback-only. This is a
containment guard, not a deployment mechanism.

## Release-blocking gates

| Gate | Required evidence | Current status |
|---|---|---|
| Identity provider | Private Keycloak Authorization Code + PKCE and BFF session/refresh/logout interoperability verified in disposable CI; approved staging/production issuer, client, redirect registration, signing-key rotation and outage behavior | PARTIAL — private CI verified; real environment blocked |
| BFF integration | Same-process Express composition and opt-in runtime wiring, single listener, bounded HTTP settings, Core pool lifecycle and shared PostgreSQL rate limiting implemented/tested; staging configuration, ingress policy, operational abuse controls and deployment validation remain | PARTIAL — private runtime verified |
| Authenticated API | Opt-in private authenticated composition and tenant router are implemented; verify every intended business route, route-level authorization coverage and staging exposure policy before use | PARTIAL — limited private routes only |
| Authorization | Each real domain operation uses the audited authorization boundary and resource-level policy; owner/admin/manager/editor/viewer tests cover allow and deny | BLOCKED |
| Tenant data | PostgreSQL RLS/session integration and tenant membership routes have private CI evidence; complete domain schemas, staging role/grant validation, migration/rollback rehearsal and broader cross-tenant business-operation coverage remain | PARTIAL |
| Key management | Runtime requires separate explicit 32-byte keys; external secret manager, versioned key rotation/re-encryption, coordinated multi-instance provisioning and emergency revocation drill remain | BLOCKED |
| Database operations | Disposable PostgreSQL CI integration is verified; staging/production TLS CA and hostname validation, separate migration/runtime roles and grants, connection budgets, pool limits, backups, restore and failover rehearsal remain | PARTIAL |
| Audit | Durable security audit coverage for auth/session/authorization/admin actions; append-only access controls; export/retention/alerting and tamper-response process | PARTIAL |
| Privacy and retention | Data inventory/classification, lawful basis and privacy notices, retention/deletion schedule, subject-request workflow and data-processing agreements | BLOCKED |
| Resilience | No staging backup/recovery evidence yet; encrypted backups, restore test, measured RPO/RTO, disaster recovery and incident runbooks remain | BLOCKED |
| Operations | Structured redacted logs, metrics/traces, alert ownership, on-call, capacity/load testing, dependency patching and vulnerability response | BLOCKED |
| Supply chain | Pinned actions/dependencies, provenance/SBOM, artifact signing and deployment attestations; protected branch and review rules | PARTIAL |
| Independent review | External security review and remediation retest of the exact release candidate SHA | BLOCKED |
| Release approval | Founder approval after evidence review; explicit deployment target and rollback plan | BLOCKED |

## Required staged path

### Stage 1 — private integration

1. Preserve the current Core Engine lifecycle and loopback-only runtime.
2. Use the Express-compatible BFF middleware in the existing HTTP process (available as a factory); wire it into Core startup/shutdown only after provider, database and key configuration are approved. Do not start a second listener.
3. Define a single request trust boundary: proxy handling, canonical origin, forwarded-header policy, request limits, timeouts and rate limits.
4. Add authenticated request context to the API and make every route explicitly public or protected.
5. Introduce actual tenant-owned domain services only when their data contracts and repository boundaries exist; do not invent placeholder business endpoints.
6. Require every tenant operation to use `runAuthorizedTenantOperation` or a reviewed equivalent with the same membership, permission, resource-scope and audit guarantees.
7. Test with disposable PostgreSQL using the exact runtime-role grants intended for staging.

### Stage 2 — controlled staging

1. Provision an isolated staging account/project and database; never reuse production secrets.
2. Configure the approved OIDC client, HTTPS ingress, DNS, certificates and external secret manager.
3. Provision separate migration and application database roles. The application role must not own tables, be superuser, or have `BYPASSRLS`.
4. Run migrations from a reviewed release artifact; rehearse forward migration, rollback limits and recovery from partial failure.
5. Exercise login/logout, session expiry/revocation, CSRF, account recovery, identity link/unlink, tenant switching, role changes, audit durability and provider/database outages.
6. Run load, soak, dependency, DAST and independent penetration tests. Fix and retest all release-blocking findings.
7. Verify backup restoration and incident response with measured RPO/RTO.

### Stage 3 — production candidate

A production candidate must be an immutable commit SHA with:
- all required CI jobs green on that exact SHA;
- reviewed migration and infrastructure changes;
- signed build provenance and a deployable artifact;
- complete staging test evidence;
- no unresolved critical/high security findings;
- independent security review and remediation retest;
- approved privacy, retention, support and operational procedures;
- an explicit rollout, monitoring, rollback and data-recovery plan.

### Stage 4 — production authorization

Production deployment is a separate Founder decision. Passing engineering gates does not itself authorize merge, release, DNS changes, public exposure, customer onboarding or data migration.

## Immediate next engineering work

Do not repeat private CI checks already recorded as passing unless a relevant source/configuration change invalidates that evidence. The next work is limited to the remaining environment and acceptance gaps:

- Provision an isolated Private Staging account/project and database using approved, non-production test credentials.
- Integrate an external secret manager; define key ownership, versioning, rotation, revocation and recovery procedures for all independent keys.
- Provision separate migration and runtime database roles with least privilege; validate TLS CA/hostname checks, grants, connection budgets and fail-closed behavior.
- Execute backup and restore rehearsal and record measured recovery evidence (RPO/RTO).
- Validate tenant isolation and authorization against the exact staging database roles and the implemented tenant routes; do not claim coverage for domain routes that do not exist.
- Establish redacted logs, monitoring, alert ownership, incident response and privacy/data-retention procedures.
- Reconcile this document whenever new exact-head evidence changes a gate. Keep private CI evidence distinct from staging evidence and independent review.
- Obtain independent security review and remediation retest before any real customer-data use or production candidate.

The authenticated runtime wiring, disposable Keycloak/PostgreSQL integration, and shared rate-limit implementation are already documented above; they are not listed as unstarted work.

## Evidence discipline

Record the exact source SHA, CI run IDs, environment versions, migration versions, test role grants and test results. Distinguish unit tests, mocked integration tests, real PostgreSQL tests, staging tests and independent review. Never promote a claim from one evidence class to another.


## Latest configuration-guard verification

- Code commit: `b4bd8e3f440b40ac797d7ef804a6003d741d87c8`.
- Exact-head GitHub Actions run: `47459990089` — completed successfully, **8/8 jobs passed**.
- Passed: Node 22 full verification on Ubuntu/macOS/Windows; Node 24 security-focused verification on Ubuntu/macOS/Windows; PostgreSQL 16 RLS/session integration; dependency security audit.
- The regression tests confirm production binds are limited to loopback while development behavior remains unchanged.
- This verifies the guard only. It does not mean the Core API/BFF is production-integrated or authorize public exposure.


## Same-process BFF composition adapter — implementation in draft

- Added `createSecurityBffMiddleware(...)`, which performs OIDC discovery and creates the existing Postgres-backed session/login handlers, then returns an Express-compatible middleware. It does not create or listen on another HTTP server.
- The middleware only claims the four currently implemented OIDC routes and calls `next()` for unrelated paths, allowing the host application to retain ownership of dashboard, liveness and future API routing.
- The adapter applies the BFF security headers and rejects logout bodies before handler invocation. It must be mounted before `express.json()` so BFF request bodies are not parsed before route-level rejection.
- The single Core HTTP server now applies bounded parser/connection settings: 10-second headers timeout, 30-second request timeout, 5-second keep-alive timeout, at most 100 headers and 1,000 requests per socket. Runtime tests assert these values.
- The API now exposes `createApiApp({ securityBff })` as a safe composition seam. An injected security middleware is mounted after the global request budget but before `express.json()`; the exported default `app` remains unchanged and does not activate the BFF.
- The existing `createSecurityBffServer(...)` factory remains available for isolated private tests; neither factory is activated by `src/server.ts`.
- Request-level tests exercise the middleware through an Express app and verify both BFF handling and pass-through to a later route.
- This is a composability milestone, not runtime activation: startup/shutdown ownership, provider/database/key configuration, production rate-limit key/database provisioning, authenticated API context and route-level authorization remain open.


## Exact-head verification — 2026-12-05

- Source SHA: `9391e5936015c29e5ba39c7d02e279412c86cc5a`.
- Push run `47464739534`: **9/9 jobs passed**.
- Pull-request run `47464747345`: **9/9 jobs passed**.
- Both exact-head runs include successful PostgreSQL RLS integration, dependency security audit, Node 22 full verification on Ubuntu/macOS/Windows, Node 24 security-focused verification on Ubuntu/macOS/Windows, and the disposable real-Keycloak OIDC interoperability test.
- The Keycloak job log confirms the pinned Keycloak image was downloaded and the real Authorization Code + PKCE S256 test passed (1 test).
- This is private CI evidence only. It does not change the release-blocking statuses above, approve the architecture for production, or authorize merge, release, public exposure, customer data, or deployment.


## Real Keycloak-to-BFF session lifecycle — private CI evidence (2026-12-05)

- Source/test SHA 3b6495565fbef28116e628bb6001f29ef94c8235 passed push CI run 47465381671: 9/9 jobs.
- The dedicated integration job started the pinned Keycloak container on loopback and used an ephemeral PostgreSQL 16 service with the repository migrations applied.
- The real provider flow was exercised through the production Express BFF middleware: login, authorization callback, internal identity lookup, encrypted Postgres session creation, authenticated session lookup, refresh through Keycloak's token endpoint with the durable refresh reservation, and logout/revocation.
- The dedicated job log confirms the Keycloak integration test file completed with 2/2 tests passed. The full workflow also passed PostgreSQL RLS integration, dependency audit, Node 22 full verification on Ubuntu/macOS/Windows, and Node 24 security-focused verification on all three operating systems.
- This closes the earlier private-validation gap for the basic Keycloak + Postgres BFF session lifecycle only. It does not activate the BFF in the default server, add authenticated business routes, provision production identity/database/key infrastructure, or establish production readiness.
- Remaining release blockers include approved production hosting and data residency, external secret management and key rotation, production database roles/TLS/backups, production rate-limit key/database provisioning, authenticated domain APIs and per-operation authorization, audit retention/export/alerting, privacy/retention/legal review, monitoring/on-call/incident response, disaster recovery, independent security review, controlled staging, and separate Founder release authorization.


## Protected API composition boundary — implementation added 2026-12-05

- An opt-in `createAuthenticatedApiApp(...)` factory now composes the OIDC BFF and PostgreSQL session authentication middleware with an explicitly supplied protected Express router.
- The API audience is explicit and independent from the OIDC web client ID. The session-auth boundary checks the opaque host-only session cookie, active persisted session, exact configured Origin and CSRF token for mutations, updates idle expiry, and constructs a trusted internal principal whose expiry cannot exceed the session idle/absolute limits.
- The factory does not listen or own pools/secrets; it is not wired into the default runtime. No authenticated business endpoints have been defined or exposed. The default application remains private and loopback-only under production config.
- The associated Keycloak/PostgreSQL test and middleware unit tests have been added. Latest exact-head CI is pending; no test-success claim is made until all required jobs complete.
- This closes an application-composition design gap only. It does not satisfy production readiness: business route authorization and tenant-scoped data access, production rate-limit key/database provisioning, production database grants/TLS/backups, external secret manager/key rotation, deployment architecture/data residency, privacy/retention, monitoring/on-call, incident response, disaster recovery, independent security review, controlled staging, and separate Founder release approval remain mandatory.


## Shared PostgreSQL rate limiting and protected API composition — private CI evidence

- The opt-in `createAuthenticatedApiApp(...)` factory composes the OIDC BFF, PostgreSQL session authentication, CSRF validation, protected JSON parsing, and a caller-supplied `/api` router. It does not listen or take ownership of pool/secrets. The default application/server remains unchanged and unauthenticated business routes are not exposed.
- Authenticated API responses receive no-store/security headers. Session principal expiry is bounded by the idle and absolute session limits. API audience is explicit and independent from the OIDC web client ID.
- The authenticated composition now uses `PostgresRateLimitStore` with migration 022. Counters are atomic and shared across instances; client identifiers are HMAC-SHA-256 hashed with a dedicated shared 32-byte secret. The same key must be provisioned to all instances. The store performs bounded stale-row cleanup and fails closed on database errors.
- Exact source/test SHA `78c838972f5c6bc44771bcc7f2aeb6d8ab5944f9` passed push CI run `47467776236`: **9/9 jobs passed**. PostgreSQL integration passed 3 files / 9 tests; the Keycloak/BFF/PostgreSQL integration passed 2/2 tests; all Node 22 platform suites, Node 24 security-focused suites, and dependency audit passed.
- Production still requires explicit database-role grants for `api_rate_limit_counters` (`SELECT`, `INSERT`, `UPDATE`, `DELETE`), strict TLS, backups and recovery, an approved secret manager and coordinated HMAC/session-key rotation, business route and tenant-operation authorization, privacy/retention decisions, monitoring/on-call, incident response, independent security review, controlled staging, and separate Founder release approval.
- Push CI is green for the exact source SHA. The corresponding pull-request event was pending when this evidence was recorded; this document does not imply a green PR-event run or production readiness.


## Latest exact-head CI result

- Source/test implementation SHA: `78c838972f5c6bc44771bcc7f2aeb6d8ab5944f9`.
- Latest documentation-inclusive branch head before this evidence note: `7aec7a9d369b104ba46b7cbabb441c97d27bbbac`.
- Push CI run `47467976537`: **9/9 jobs passed** on that exact head.
- Pull-request CI run `47467982581`: **9/9 jobs passed** on that exact head.
- Both workflows passed the PostgreSQL RLS/session/rate-limit integration, dependency audit, Node 22 full verification across Ubuntu/macOS/Windows, Node 24 security-focused verification across Ubuntu/macOS/Windows, and the real Keycloak + PostgreSQL BFF interoperability test.
- This confirms private CI validation only. The default runtime is not activated; no authenticated business routes are released; all production gates and separate Founder release approval remain in force.


## First tenant API route — private integration only

- Added `createTenantRouter(pool)` with a minimal `GET /tenant/profile?tenantId=...` read endpoint. It requires the trusted session principal supplied by the authenticated API middleware; caller-provided user IDs or role claims are never accepted.
- The tenant selector is treated only as an untrusted resource selector. The operation runs through `runAuthorizedTenantOperation(...)`, verifies active membership and the `tenant.read` permission inside the RLS-scoped PostgreSQL transaction, and records authorization denials through the append-only security audit sink.
- Cross-tenant and inactive-membership denials return the same not-found response to avoid confirming another tenant's existence. Invalid selectors are rejected before database access; persistence failures fail closed.
- The router is not mounted by the default `src/server.ts` runtime. It must be supplied to `createAuthenticatedApiApp(...)` by an explicitly configured host. No public listener or production route was enabled.
- Added boundary tests for missing principals and malformed selectors, plus PostgreSQL integration coverage for own-tenant reads and cross-tenant denial. The latest commit's CI status must be checked before treating these tests as passed.
- This is the first narrow API vertical slice, not a complete business API. Customer, product, order, marketing, reporting, membership administration, and tenant lifecycle routes remain unimplemented and must each be designed around their specific permission and audit contracts.


## Tenant membership API governance — private integration only

- Extended the protected tenant router with `GET /tenant/members` guarded by `tenant.members.read`, and `PATCH /tenant/members/:membershipId/status` guarded by `tenant.members.manage`.
- Membership status transitions are executed only inside the verified tenant/RLS transaction. The target row is locked, version-checked, and updated with lifecycle metadata. The corresponding append-only membership audit event is inserted in the same transaction, satisfying the database's deferred audit trigger.
- Owner lifecycle changes and self-directed lifecycle changes are explicitly denied and audited. Invalid transitions are denied and audited; repeated requests are recorded as no-ops. The API does not expose invitation tokens or identity fingerprints.
- Role changes are intentionally not implemented: the database lifecycle trigger treats role as immutable pending a separate ownership/role-governance design. Owner transfer is also excluded.
- Added request-boundary tests and a PostgreSQL integration test for member listing plus an audited owner-authorized suspension. Exact-head CI has not yet been confirmed for this change set.
- These endpoints are not mounted by the default server and do not constitute production activation. Invitation creation/revocation/acceptance, owner transfer, role assignment, and full member onboarding remain separate work.


## Migration-contract coverage for shared rate-limit storage — 2026-12-05

- Added migration 022 to the PostgreSQL foundation migration contract test registry.
- The migration test now asserts the shared counter table, hashed key column, nonnegative hit constraint and expiry index, in addition to the existing reversible-migration checks.
- This closes a test-coverage omission: migration 022 already existed and was exercised by the live PostgreSQL workflow, but was not included in the unit-level migration contract registry.
- Exact-head CI evidence is recorded only after the current commit's push and pull-request workflows complete.


## Private authenticated runtime wiring — implementation in draft (2026-12-06)

- `src/server.ts` now has an explicit opt-in path controlled by `RINOVYX_AUTHENTICATED_API_ENABLED=true`. The default remains disabled and continues to start the existing Private Alpha app.
- Opt-in activation is rejected in `NODE_ENV=production` and requires a loopback host. It requires explicit PostgreSQL, OIDC, API-audience and three independent 32-byte key values; malformed key encodings and mismatched HTTPS callback origins fail configuration validation.
- The enabled path creates one PostgreSQL pool, verifies database connectivity before accepting HTTP traffic, and composes `createRinovyxAuthenticatedApiApp(...)`. That factory mounts the OIDC BFF, PostgreSQL session authentication, CSRF checks, shared PostgreSQL rate limiting and the RINOVYX authenticated router into the existing Express application. No second listener is created.
- The PostgreSQL pool is registered as a Core lifecycle resource. The existing runtime drains HTTP before Core shutdown; the pool is then closed through the Core resource cleanup path. Startup failures close the pool without masking the original error.
- The runtime does not apply migrations. The disposable database must be migrated separately before the private authenticated app is used. No production provider, production database, external secret manager, staging account, DNS, TLS ingress or public endpoint was provisioned. No live financial operation or customer-data onboarding is enabled.
- The opt-in path is restricted to private development/test execution. The CI Keycloak and PostgreSQL services are disposable test infrastructure and are not production provider activation.

### Exact-head verification for runtime wiring

- Source/config/test head: `6a8c00d3df114bc8d7bc7ada5a9e852319efdefb`.
- Push CI run `47659618034`: **9/9 jobs passed**.
- Pull-request CI run `47659623046`: **9/9 jobs passed**.
- Push Browser E2E run `47659617996` and Pull Request Browser E2E run `47659623084`: both passed.
- The Keycloak + PostgreSQL BFF interoperability job passed **2/2 tests** on the push run. PostgreSQL RLS integration, dependency audit, Node 22 full verification across Ubuntu/macOS/Windows and Node 24 security-focused verification across Ubuntu/macOS/Windows also passed.
- This verifies repository code and disposable CI infrastructure only. It does not establish a separately provisioned private staging environment or production readiness. PR #143 remains Draft/Open/Unmerged; merge, release and public deployment remain separately gated by Founder approval.
