> Branding note (2026-12-13): This document originated under the former INFINYX product name. Its historical statements and dated implementation status are retained for audit provenance; verify all current decisions against the active RINOVYX product charter and implementation records.

# RINOVYX Security Foundation — Historical Architecture Record

- Document ID: INFINYX-SECURITY-FOUNDATION-001
- Status: INTEGRATION DESIGN / NOT MERGE-READY
- Target: release/core-engine-b01-baseline
- Baseline: b51ddb532cf8a8ad7a1b0d44caaa796a6302b49b
- Scope: Identity, Authorization, Tenant Isolation, Data Protection, Security Audit

## Executive decision

Security Foundation is the first platform capability to integrate before Store, Customer, Product, Order, Marketing, Commission, or Agent modules.

The repository already contains substantial prior implementation work in PRs #68 and #70–#76. The correct strategy is selective, evidence-based porting, not rewriting the security system and not merging historical feature branches wholesale. Historical code and CI evidence are not active product capabilities until selectively ported, re-tested and wired into the current Core runtime.

## Verified current baseline

The current release branch is based on b51ddb532cf8a8ad7a1b0d44caaa796a6302b49b.

The root package requires Node.js >=22.12.0, uses Express 5, Zod, Pino, TypeScript, Vitest and SQLite-backed Core audit persistence. src/server.ts starts the Private Alpha Core Engine. The API exposes the private dashboard and GET /health. It does not currently wire OIDC, web sessions, user authentication, tenant membership or PostgreSQL RLS into the running API.

## Historical implementation inventory

PR #68 contains source and design work for:
- trusted external identity and internal-user mapping;
- OIDC/JWKS token verification;
- PostgreSQL tenant-scoped transactions and RLS;
- membership lifecycle and invitations;
- Web BFF with Authorization Code + PKCE;
- server-side PostgreSQL sessions and encrypted token bundles;
- CSRF, secure cookies, logout and session revocation;
- account lifecycle, identity linking/unlinking and recovery;
- security migrations and unit/integration tests.

PR #70–#76 contain additional staged work and refresh-token concurrency/observability refinements. These PRs remain open drafts and are candidates for review, not approved release components.

A direct comparison of release/core-engine-b01-baseline with feat/adr-platform-foundation reports divergent history: 480 commits ahead and 498 commits behind, with a distant common ancestor. Therefore, do not merge or rebase the historical branch wholesale. Port files selectively and re-verify them on the current baseline.

The historical package declares Node >=22 <23, while the current baseline and user's Termux installation use Node 24. Compatibility must be verified; do not silently claim Node 24 support.

## Target request architecture

1. Receive an untrusted HTTP request.
2. Validate OIDC issuer, audience, signature, token-use and time claims.
3. Map the exact (issuer, subject) pair to an INFINYX-owned internal UserId.
4. Validate server-side session state, expiry, revocation and CSRF where browser cookies are used.
5. Treat the requested TenantId only as a selector.
6. Prove active membership for the internal user and requested tenant.
7. Authorize the requested action and resource; default deny.
8. Set transaction-local tenant context; PostgreSQL RLS enforces row isolation.
9. Execute the domain operation only inside the authorized transaction.
10. Record the security decision without credentials, bearer tokens, raw session identifiers or secrets.

A tenant identifier supplied by a client is never proof of membership or permission.

## Canonical contracts

### Identity
- UserId is a stable internal UUID.
- VerifiedExternalIdentity contains provider-verified issuer, opaque subject, audience and expiry.
- AuthenticatedPrincipal is created only after exact identity-directory mapping.
- Email, phone, display name, provider role claims, tenant claims and group claims are not authorization evidence.
- No implicit account linking or legacy membership backfill by email/phone matching.

### Session
- Browser sessions are server-side, opaque, host-only, Secure, HttpOnly and SameSite cookies.
- Session identifiers are stored as hashes; OIDC token bundles are encrypted at rest.
- Idle and absolute expiry are enforced.
- Logout, suspension, identity unlink and compromise response revoke sessions.
- CSRF protection applies to cookie-authenticated state-changing requests.
- Refresh-token rotation is serialized and fails closed on ambiguous persistence outcomes.

### Authorization
- Authentication and authorization are separate.
- Role names do not replace operation-level permissions.
- Every protected operation supplies action and resource context.
- Default decision is deny.
- Membership and role changes are governed, versioned and audited.
- Privileged operations may require step-up authentication.

### Tenant isolation
- Membership is keyed by internal UserId.
- Tenant context is bound to one database transaction.
- PostgreSQL RLS is enabled and forced on tenant-owned tables.
- Application DB role does not own protected tables and has no BYPASSRLS.
- Composite foreign keys prevent cross-tenant references.
- Missing, suspended, removed, malformed or stale membership fails closed.
- Legacy memberships without exact internal-user mapping remain unauthorized pending review.

### Data protection
- Secrets come from a deployment secret facility; none are committed.
- Encryption keys are purpose-separated, versioned and rotatable.
- Session/token material uses authenticated encryption.
- Database TLS verifies certificate and hostname.
- Logs redact credentials, authorization headers, cookies, tokens, recovery codes and invitation secrets.
- Retention, backup, restore, key rotation and incident response are prerequisites for sensitive workloads.

### Security audit
Events include authentication success/failure, invalid token, session creation/revocation, CSRF rejection, account state change, identity link/unlink, recovery, membership change, authorization denial, cross-tenant attempt and privileged action. Audit payloads use fixed event codes and correlation identifiers and exclude secrets and raw provider errors.

## Work packages and acceptance gates

| Package | Scope | Acceptance gate |
|---|---|---|
| SF-00 | Inventory historical PRs, files, migrations, tests and CI | Provenance and conflict classification for every candidate |
| SF-01 | OIDC/JWKS, exact identity mapping, trusted principal | Invalid issuer/audience/signature/token-use and unknown identity fail closed |
| SF-02 | BFF, PKCE, state/nonce, server session, CSRF, logout, refresh | Replay, fixation, CSRF, revoked/expired session and refresh races rejected |
| SF-03 | Central permission contract and resource/action checks | No implicit allow, privilege escalation or stale-membership access |
| SF-04 | Transaction-bound tenant context, RLS, least-privilege DB role | Two-tenant PostgreSQL tests prove no cross-tenant read/write/reference |
| SF-05 | TLS, secret boundaries, encryption/key versions, redaction | No secrets in repo/logs; key and backup procedures reviewed |
| SF-06 | Security event schema and append-only controls | Security decisions audited without secret-bearing fields |
| SF-07 | Wire principal and authorization into current Core/API | Protected routes cannot bypass security; Core lifecycle regressions pass |
| SF-08 | Unit, API, PostgreSQL/RLS, OIDC/Keycloak, concurrency, migration and dependency tests | CI passes on exact integrated head and supported Node matrix |
| SF-09 | Keycloak, DB role, TLS, backups, restore, retention, monitoring, incident response | Separate controlled private-environment review |

## Integration rules

1. Preserve current Core Engine lifecycle and B-01 shutdown guarantees.
2. Do not replace the root package manifest or lockfile with historical versions.
3. Port source and migrations selectively; preserve migration ordering and rollback safeguards.
4. A standalone BFF process is not considered integrated until its trust boundary is explicitly wired to Core/API.
5. Do not activate authentication with placeholder issuer/client credentials.
6. Do not automatically infer legacy identities.
7. Keep local validation loopback-only.
8. Unit tests alone do not prove tenant isolation; PostgreSQL RLS tests must use a non-owner, non-BYPASSRLS role.
9. Do not claim production readiness or independent security approval without evidence.

## Approved persistence boundary

The Founder explicitly approved this split on 2026-12-05:

- PostgreSQL is authoritative for identities, web sessions, login transactions, memberships, tenant data, authorization state and tenant-scoped security records.
- SQLite remains the local Core Engine operational audit store for the Private Alpha runtime during migration.
- No implicit replication, shared transaction, or dual-write is assumed between PostgreSQL and SQLite. If security events must be correlated across stores, use an explicit outbox/export contract with idempotency, bounded retries, redaction and observable failure handling.
- PostgreSQL must use a least-privilege application role, verified TLS outside local development/test, migration ownership separated from runtime access, and tested backup/restore.
- SQLite remains loopback/local-only and its existing operational limitations remain in force.

## Open integration gates

- Historical security branches diverged substantially from the current Core release.
- Founder approved a dual-store boundary: PostgreSQL is the system of record for identity, sessions, memberships, tenant-owned business data and tenant-scoped security state; the existing SQLite store remains dedicated to local Core Engine operational audit during the transition. These stores must not be treated as interchangeable or silently dual-written. A documented event/export bridge, retention model and failure policy are required before cross-store reporting.
- Current API has no protected business routes for end-to-end authorization.
- Live Keycloak configuration, production secret store, operational key rotation, backup/restore and incident response are not configured.
- Node 24 compatibility of the historical package is unverified.
- No live provider, staging database, credentials or deployment target is authorized or available in this task.

## Status

- [x] Historical source/PR inventory initiated.
- [x] Current release baseline and runtime inspected.
- [x] Branch divergence measured.
- [x] Integration boundary and security contracts documented.
- [x] Founder decision recorded: PostgreSQL owns identity/session/tenant data; SQLite remains local Core operational audit during transition.
- [ ] Selective source port into current Core repository.
- [ ] Core adapter and protected-route integration.
- [ ] PostgreSQL RLS tests on integrated branch.
- [ ] OIDC/Keycloak ephemeral CI on integrated branch.
- [ ] Node 22 and Node 24 compatibility verification.
- [ ] Independent security review of exact integrated commit.
- [ ] Founder review of final implementation PR.

This is an isolated integration work area. No historical PR is merged or modified. No credentials, live provider, staging database, public endpoint or Termux runtime is changed.

**Release status: NOT APPROVED.**


## Implementation progress — 2026-12-05

The following source has now been selectively ported from the historical security work into this isolated branch:

- OIDC discovery/JWKS verification with strict issuer, audience, authorized-party, access-token-type, signature, expiry and key-selection checks.
- A trusted internal principal contract keyed by the stable internal UserId; client-supplied tenant/role claims do not grant authorization.
- A bearer middleware adapter and principal authenticity marker.
- Transaction-bound tenant context with active membership lookup, fail-closed behavior, rollback handling, and protection against using a transaction after completion.
- Tenant membership lookup and explicit role allow-list checks.
- Positive and negative unit tests for identity verification, forged principals, membership denial, role checks and transaction failure behavior.

Verification for the integrated head currently in CI:
- TypeScript typecheck and production build passed on the Ubuntu runner.
- Unit/API tests passed on the Ubuntu runner, including the newly added security test files.
- Private Alpha loopback smoke test and process lifecycle tests passed on the Ubuntu runner.
- Windows and macOS matrix jobs are still running; the full matrix is not yet green.
- The initial identity-test run failed because the test file was relocated without updating its import path. The path was corrected; subsequent exact-head CI verification is recorded below.

Not yet ported or proven:
- PostgreSQL driver/pool and migration runner/dependency lockfile.
- Executable PostgreSQL schema migrations, least-privilege role provisioning and forced-RLS integration tests.
- Web BFF, PKCE login, CSRF/session persistence, refresh concurrency and revocation.
- Core API route-level authorization and business-domain runtime wiring.
- Security audit bridge between PostgreSQL and the existing SQLite operational audit store.

The source added so far is not mounted into the live API. It does not activate authentication or tenant-scoped business routes. The current server remains unchanged and loopback-only.


### PostgreSQL schema-port update

- Historical migrations 001–005 have been selectively copied into this branch: tenant base schema, membership lifecycle/audit, tenant invitations/outbox, internal users/external identities, and internal-user membership mapping.
- Static migration-contract tests now check the presence of the tenant context/RLS declarations, membership lifecycle constraints, invitation storage boundaries and immutable external identity schema.
- These migration files are not yet executable from the current root package: the PostgreSQL driver and migration runner are not installed in the current package manifest/lockfile.
- No migration has been run against any database. No PostgreSQL role, schema, RLS policy or live data has been changed.
- Static tests do not substitute for applying migrations to PostgreSQL and testing with a non-owner, non-BYPASSRLS application role.


### Session protection primitives update

- Ported opaque session-ID and CSRF-token generation, strict base64url validation, SHA-256 secret hashing, timing-safe CSRF comparison, and AES-256-GCM encryption/decryption for token bundles and OIDC transaction payloads.
- Ported host-only `__Host-` Secure/HttpOnly/SameSite=Lax cookies for session and login/recovery transaction bindings.
- Added exact-origin validation and synchronizer-token CSRF checks for mutating requests.
- Added tests for authenticated-encryption tampering, malformed secrets, cookie attributes/duplicate handling, safe methods, same-origin enforcement and invalid CSRF tokens.
- These are standalone primitives only. No cookie is issued by the live server, no session store is active, and no OIDC login flow is mounted.


### PostgreSQL, OIDC BFF and real-database verification update

- Added the PostgreSQL driver, migration runner, OIDC client library and type declarations with a regenerated/verified lockfile. `npm ci` and dependency audit passed in CI.
- Added a strict-TLS PostgreSQL pool factory and a restricted tenant transaction adapter. The pool factory does not connect until a caller uses it.
- Ported PostgreSQL web-session persistence, durable refresh reservation/observer logic, OIDC login transaction persistence, OIDC BFF handlers and a private OIDC-only HTTP server assembly. The assembly returns an unlistened server; it does not bind or expose a port.
- Ported migrations 006–016 for web sessions, login transactions, external-identity lifecycle/security workflows, account-security/recovery/outbox handling and durable refresh reservations. The append-only security-audit schema is migration 020 so the historical migration order remains intact.
- Tenant audit events now require the existing trusted tenant transaction. The sink verifies the transaction-bound tenant and actor and writes inside that transaction; it never sets tenant RLS context from an event-supplied tenant ID. Global events use an empty tenant context in a separate transaction.
- CI applies all migrations to a disposable PostgreSQL 16 service and runs real-database integration tests using a non-owner, `NOSUPERUSER`, `NOBYPASSRLS` application role. Verified cases include cross-tenant read/write isolation, active-membership denial, tenant-scoped audit visibility/insertion, one-time refresh reservation, concurrent refresh rejection and recovery after app-pool disconnect.
- Earlier authorization head `4ceba9f0d41a1d323ff1780727c054d495bbe57f` completed its CI run successfully. The latest exact head and run are recorded at the end of this document.

### Remaining security gates

- Node 24 full Core test suite is not claimed as green: an existing unrelated `ProcessIsolatedPolicyEngine` heap-limit test fails under Node 24. Node 24 currently runs the security-focused suite, typecheck, build, migration checks, runtime smoke test and process lifecycle tests; Node 22 runs the full suite.
- No real OIDC provider credentials or issuer configuration have been supplied; the BFF is not mounted into the Core API and no BFF server is listening.
- An initial default-deny role-to-permission matrix, transaction-bound authorization guard, fail-closed denial audit, and `runAuthorizedTenantOperation` application boundary are implemented in `src/security/`. Exact-head CI covers role boundaries, audit persistence failures, protection against invoking denied operations, and PostgreSQL audit durability. This remains an engineering baseline; wiring into each actual protected domain operation and API route remains required.
- Multi-key encryption-key rotation/key-version registry, external secret-manager integration and production key provisioning are not implemented. Existing encryption primitives use authenticated encryption and separate purpose keys in the BFF assembly, but this is not a complete key-management system.
- No staging deployment, public bind, production database mutation or release merge has occurred.


### Review finding — membership denial audit boundary (closed in latest draft)

The initial review identified that absent, suspended, malformed or otherwise invalid membership was rejected during transaction bootstrap, before the tenant-scoped authorization audit path could run.

The latest implementation closes this gap for calls made through `runAuthorizedTenantOperation`:
- `withTenantTransaction` rolls back the tenant-scoped transaction before invoking the membership-denial callback.
- The callback persists a global `tenant.access.denied` event in a separate transaction with `tenant_id = NULL`; it never copies the untrusted tenant selector into the event.
- The event contains the validated internal actor ID, correlation ID, fixed resource type and safe `inactive_membership` reason.
- Audit persistence failure propagates and the protected callback is never invoked.
- The PostgreSQL 16 integration test queries the persisted event after rejection using the non-owner, `NOBYPASSRLS` test role.

This closes the identified membership-bootstrap audit gap for the application wrapper. It does not claim that every possible authentication failure or every direct low-level call to `withTenantTransaction` is globally audited; callers that need this guarantee must use the audited application boundary.


## Latest exact-head verification — 2026-12-05

- Commit: `ddf91fe662a9246fe65d840a45c88c6784e38b32`.
- GitHub Actions run: `47454950949` — completed successfully, **8/8 jobs**.
- Passed: PostgreSQL 16 RLS/session integration; Node 22 full verification on Ubuntu, macOS and Windows; Node 24 security-focused verification on Ubuntu, macOS and Windows; runtime smoke tests; process lifecycle tests; migration checks; dependency security audit.
- The PostgreSQL integration test verifies durable global audit persistence for a missing tenant membership after rollback.
- PR #143 remains Draft/Open/Unmerged. No release or public deployment.


### Audit and browser-boundary hardening follow-up

- Added migration 021 to make both `tenant_membership_audit_events` and `tenant_invitation_audit_events` append-only at the database layer. The triggers reject UPDATE and DELETE, and rollback refuses to remove this protection while either audit history exists.
- Session and OIDC login transaction cookie readers now reject duplicate cookie names rather than selecting the first ambiguous value. Regression tests cover single-cookie acceptance and duplicate rejection.
- The tenant authorization path now uses the exact membership snapshot locked at transaction entry; membership role/generation is not re-read from a potentially newer concurrent membership generation.
- Missing-membership global audit now runs only after rollback and release of the tenant PostgreSQL client, avoiding pool exhaustion/deadlock with a one-connection pool.
- The prior exact head `5c7dfa1a49a7999469538e5ffabab7aa7c145992` passed CI run `47457636457` (8/8). The migration 021 and its migration-contract test are later changes; their exact-head CI result is recorded in the next verification entry.


## Latest exact-head verification — 2026-12-05

- Exact code head: `3361072ec7b28d52c718fbbcd272771c136d9b4b`.
- Exact-head GitHub Actions run: `47458265212` — completed successfully, **8/8 jobs passed**.
- PostgreSQL 16 integration passed, including:
  - transaction-bound tenant RLS and cross-tenant read/write denial;
  - committed global denial audit after membership bootstrap rollback;
  - rejection of UPDATE and DELETE against both tenant membership and tenant invitation audit history, even when the isolated test role is explicitly granted those DML privileges;
  - durable session refresh reservation/concurrency cases.
- Node 22 full verification passed on Ubuntu, macOS and Windows. Node 24 security-focused verification, typecheck, build, migration validation, runtime smoke and process lifecycle checks passed on Ubuntu, macOS and Windows.
- Dependency security audit passed.
- PR #143 remains Draft/Open/Unmerged. No merge, release, public deployment or live provider activation.


## Latest governance-retention verification — 2026-12-05

- Exact code head: `e1e508ea61c6d712bc6faeabbea9adcdaafb2f45`.
- Exact-head GitHub Actions run `47458512458`: **8/8 jobs passed**.
- Migration 021 now also rejects direct DELETE of tenant membership and invitation lifecycle rows; status transitions remain the supported lifecycle path.
- PostgreSQL integration explicitly grants the isolated test role DELETE privileges and confirms the membership and invitation rows remain present after rejected delete attempts. Both governance audit tables also reject UPDATE/DELETE under the same test role.
- PostgreSQL 16 integration, Node 22 full verification on Ubuntu/macOS/Windows, Node 24 security-focused verification on Ubuntu/macOS/Windows, migration validation, runtime smoke/process lifecycle checks and dependency audit all passed.
- These database guards protect retained lifecycle history; they do not replace application-level authorization for legitimate role/status transitions.


## OIDC BFF transport hardening — 2026-12-05

- The assembled `createSecurityBffServer` now applies the shared no-store, anti-framing, no-sniffing, referrer and restrictive CSP response headers on every response.
- Logout rejects request bodies before invoking the session handler; rejected or unknown request targets are drained so unread bodies do not linger on keep-alive connections.
- OIDC configuration is validated at the server assembly boundary before discovery is attempted, rather than relying only on the discovery helper to validate it.
- Regression tests cover response headers, body rejection, handler non-invocation and invalid configuration.
- Exact code head `9738a898e35adb11029ddaf02840d08b18099717` passed CI run `47458894275`: **8/8 jobs passed**, including PostgreSQL 16 integration and the Node 22/24 cross-platform matrix.
