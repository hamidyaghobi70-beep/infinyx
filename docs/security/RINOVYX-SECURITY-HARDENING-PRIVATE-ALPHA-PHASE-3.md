# RINOVYX Security Hardening — Private Alpha Phase 3

- Status: IMPLEMENTED FOUNDATION / PRIVATE-ALPHA READINESS NOT APPROVED
- Review baseline: `bb73ce46a554097bdca7ab6cc31e813215b6f7c7`
- Pull request: #143 — Draft / Open / Unmerged
- Scope: authorization, tenant isolation, web sessions, security audit, and private-alpha operational gates

## Executive decision

The repository contains a substantial security foundation and protected API composition path. This phase records the implemented controls and makes the remaining operational and evidence gaps explicit. It does **not** declare the application ready for real customer data, public exposure, or production.

The default Core/API entry point still does not activate the OIDC BFF or authenticated tenant router. The authenticated API is an opt-in composition factory. Until the Founder approves provider, database, key-management and runtime configuration, the existing application remains unactivated and loopback/private.

## 1. Authorization

Implemented:
- A closed permission vocabulary in `src/security/tenant-authorization.ts`; unknown permission names are denied.
- Founder-approved initial role matrix for owner, admin, manager, editor and viewer, documented in `docs/security/tenant-authorization-policy-v1.md`.
- Permission checks are operation-specific and compare the requested resource tenant with the tenant bound to the trusted transaction.
- `runAuthorizedTenantOperation` establishes the tenant transaction, verifies active membership, evaluates the permission and invokes protected work only after an allow decision.
- Denial audit is written before the operation is rejected. Audit persistence failure is fail-closed.
- Store, customer, order, follow-up, dashboard and tenant routers call the authorized-operation boundary for their protected operations.

Remaining:
- Any new route or domain service must use the same audited boundary; code review must reject direct database access that bypasses it.
- Resource-specific rules and step-up requirements for sensitive financial, account-recovery, support and integration actions are not approved by the initial role matrix.
- Invitation acceptance remains separately gated on key management, verified contact claims, delivery and runtime grants.

## 2. Tenant data isolation

Implemented:
- Trusted internal principal validation; caller-supplied identity and tenant headers are not accepted as proof.
- Tenant context is set transaction-locally on a checked-out PostgreSQL connection.
- Active membership is verified inside the transaction and the membership snapshot is retained for the authorization decision.
- Tenant-owned migrations use forced row-level security where applicable; tenant operations use scoped transactions.
- Workspace discovery is derived from the authenticated internal user and active memberships, not a client-supplied tenant claim.
- Cross-tenant, inactive-membership and missing-context cases have unit and PostgreSQL integration coverage.
- Tenant audit writes reuse the already-authorized tenant transaction; the audit sink never derives RLS context from event input.

Remaining:
- Staging must use the exact least-privilege, non-owner, non-superuser, NOBYPASSRLS application role intended for the deployment.
- Verify every migration and every new tenant-owned table has RLS, appropriate policies, tenant-aware foreign keys and indexes before staging.
- Real staging migration/rollback rehearsal, backup restore and data-recovery tests have not been performed.

## 3. Session and browser request security

Implemented:
- OIDC Authorization Code + PKCE flow and a PostgreSQL-backed web-session store.
- Opaque session identifiers are stored as hashes; provider token bundles are encrypted with AES-256-GCM.
- Session cookies are host-only, HttpOnly and Secure in the HTTPS configuration; ambiguous/multiple session cookies are rejected.
- Session validity checks active account and external identity state, revocation state, idle expiry and absolute expiry.
- Session middleware enforces exact configured Origin and synchronizer CSRF token for unsafe methods before parsing the protected API request body.
- Idle expiry is refreshed with a 30-minute idle window and bounded by the absolute expiry.
- Refresh reservation protects concurrent refresh attempts; logout revokes the persisted session.
- The BFF middleware is designed to mount in the existing Express process; it does not create a second listener.

Remaining:
- Production external secret management, versioned key rotation/re-encryption and emergency key revocation drills are not configured.
- Multi-instance behavior and session/rate-limit behavior under database or identity-provider outage need controlled staging evidence.
- Confirm the approved HTTPS origin, proxy trust topology, request budgets and distributed rate-limit provisioning before runtime activation.

## 4. Security audit

Implemented:
- A closed, structured, secret-free audit event schema with bounded identifiers and enumerated event/reason values.
- PostgreSQL append-only audit storage with forced RLS and tenant-scoped writes.
- Global events are written with an explicitly empty tenant context; tenant events require a trusted transaction whose actor and tenant match the event.
- Audit write failures propagate as sanitized errors and protected operations fail closed.
- Tenant membership and invitation governance audit records have append-only database protections.

Evidence still required before Private Alpha:
- Produce a route-by-route event coverage matrix proving successful and denied authentication, session creation/revocation, CSRF rejection, authorization denial, membership changes and privileged actions are emitted at the intended points.
- Verify audit-reader authorization, retention schedule, export controls, alert ownership and tamper-response procedures.
- Do not place access tokens, refresh tokens, cookies, CSRF values, passwords, raw provider errors, customer contact details or free-form notes in audit events.

## 5. Private Alpha readiness gates

The following are hard gates, not optional follow-up polish:

1. Founder-approved OIDC issuer/client, exact redirect URI and public origin.
2. Approved hosting/data-residency decision and private staging environment.
3. External secret manager and distinct versioned keys, including rotation and revocation procedures.
4. Dedicated migration role and least-privilege runtime PostgreSQL role; runtime role must not own tables, be superuser or have BYPASSRLS.
5. Runtime lifecycle integration with one HTTP listener, bounded ingress/proxy trust, distributed abuse controls and coordinated startup/shutdown.
6. Authenticated router activation only after all preceding controls are reviewed; no placeholder credentials.
7. Real staging tests for login/logout, expiry/revocation, CSRF, role changes, tenant switching, audit durability, provider/database outage and multi-instance behavior.
8. Backup/restore rehearsal, monitoring/alerting, incident response and privacy/retention procedures.
9. Independent security review and remediation retest against an immutable candidate SHA.
10. Separate Founder approval for merge, release, public exposure and real customer data.

## 6. Explicitly out of scope / prohibited in this phase

- No merge, release, public deployment, DNS/SSL/hosting changes or runtime activation.
- No live migration against a real database and no real customer data.
- No provisioning of OIDC accounts, external secret managers, cloud resources or paid services.
- No secrets, credentials, OTPs or private keys in GitHub.
- No change to PR #17 or PR #142; PR #143 remains Draft/Open/Unmerged.
- No claim that a green CI run is production approval.

## 7. Verification recorded for the review baseline

Exact commit: `bb73ce46a554097bdca7ab6cc31e813215b6f7c7`

- Push CI run `47554423667`: 9/9 jobs succeeded.
- Pull-request CI run `47554429115`: 9/9 jobs succeeded.
- Push browser E2E run `47554423695`: succeeded.
- Pull-request browser E2E run `47554429159`: succeeded.
- CI includes PostgreSQL RLS integration, Keycloak + PostgreSQL BFF interoperability, dependency security audit, Node 22 full verification on Ubuntu/macOS/Windows and Node 24 security-focused verification on Ubuntu/macOS/Windows.
- Browser E2E verifies the RINOVYX RTL dashboard UI against controlled API fixtures; it is not a live identity-provider or production-environment test.

These results apply only to the exact commit above and the CI environments described. They do not prove production configuration, external key management, staging operations, privacy compliance, backup recovery or independent security review.

## Final status

**Security foundation: implemented and CI-verified at the review baseline.**

**Private Alpha: NOT READY / activation held.** Complete the listed operational gates and independent review before any real customer data or external exposure. A green CI run does not authorize merge, release or deployment.
