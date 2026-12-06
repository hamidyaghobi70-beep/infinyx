# RINOVYX — Private Staging Operations & Infrastructure Plan

- **Document ID:** `RINOVYX-OPS-PRIVATE-STAGING-001`
- **Version:** `0.5`
- **Status:** FOUNDER-APPROVED DOCUMENT — IMPLEMENTATION NOT AUTHORIZED
- **Document type:** Operational and Infrastructure Plan
- **Scope:** Private Staging only
- **Prepared:** 2026-12-06
- **Founder content approval:** APPROVED
- **Technical review:** REVIEWED WITH OPEN READINESS GATES
- **Implementation authorization:** NOT GRANTED

## 1. Purpose

Define the controlled preparation and operation of an isolated Private Staging environment for RINOVYX.

The environment is intended for technical acceptance tests using synthetic data only. It is not a production environment and must not be exposed to real customers.

This document consolidates the existing staging runtime requirements, infrastructure decisions, security gates, operational procedures and authorization boundaries.

## 2. Scope and exclusions

Included:
- Isolated staging application runtime.
- Dedicated staging PostgreSQL database.
- Dedicated staging OIDC configuration.
- Persistent audit storage.
- Secret and encryption-key requirements.
- Backup and recovery procedures.
- Operational acceptance tests.
- Cost and infrastructure controls.

Excluded:
- Production deployment or public launch.
- Real customer onboarding or customer data.
- Real payment, settlement or financial execution.
- Provider activation or live external integrations.
- Marketing message dispatch.
- Operational Agent activation.
- Automatic database migrations.
- Production DNS, SSL or hosting changes.

## 3. Infrastructure decision

The hosting model is Managed Hosting / PaaS.

The Founder has selected managed hosting as the preferred infrastructure approach. The final hosting provider, region, service plan and procurement decision remain unconfirmed.

Railway is documented in the existing staging runtime runbook as a possible implementation target, not as a purchased or provisioned service.

No hosting purchase or infrastructure provisioning is authorized by this document.

The selected platform must support:
- Persistent storage.
- Private service configuration.
- Environment-specific secrets.
- HTTPS and verified PostgreSQL TLS.
- Health checks.
- Controlled logs.
- One application replica for SQLite Audit persistence.
- Backup and recovery procedures.

## 4. Environment isolation

Required runtime configuration:

- `RINOVYX_DEPLOYMENT_ENV=private-staging`
- `NODE_ENV=staging`
- `HOST=0.0.0.0` only in explicitly configured Private Staging.
- `RINOVYX_AUTHENTICATED_API_ENABLED=true`
- `AUDIT_DB_PATH=/data/audit.sqlite`
- `DATABASE_SSL=require`
- `DATABASE_SSL_CA`
- `DATABASE_SSL_SERVERNAME`
- `DATABASE_URL`
- `PORT` optional; default 3000.

Production must retain its loopback-only binding restriction. Private Staging configuration must never implicitly activate authenticated APIs in Production.

The staging environment must not share production databases, credentials, encryption keys, OIDC clients, secrets or customer data.

## 5. Identity and authentication configuration

A dedicated staging OIDC realm/client is required.

Required settings:
- `OIDC_ISSUER`
- `OIDC_CLIENT_ID`
- `OIDC_CLIENT_SECRET`
- `OIDC_REDIRECT_URI`
- `PUBLIC_ORIGIN`
- `API_AUDIENCE`

The callback URI must exactly equal:

`PUBLIC_ORIGIN + /auth/callback`

The issuer, public origin and callback must use HTTPS and satisfy the application's same-origin requirements.

No production identity-provider credentials may be reused.

## 6. Secret and key management

Three independent keys are required:

- `SESSION_ENCRYPTION_KEY_BASE64`
- `TRANSACTION_ENCRYPTION_KEY_BASE64`
- `RATE_LIMIT_HASH_KEY_BASE64`

Each key must be a canonical Base64 encoding of 32 cryptographically random bytes.

Requirements:
- All three keys must be independently generated.
- Keys must not be reused across environments.
- Secrets must be stored in the hosting platform's secret manager.
- No secrets may be committed to GitHub or written into logs.
- Key rotation, revocation and recovery procedures must be documented before operational activation.

## 7. Database and persistence

Private Staging requires a dedicated PostgreSQL database.

Mandatory controls:
- PostgreSQL TLS certificate validation.
- Explicit DNS server identity validation.
- Dedicated staging credentials.
- Least-privilege application role.
- Runtime role must not be table owner, superuser or `BYPASSRLS`.
- Tenant-owned tables must have verified RLS policies.
- Database connectivity must be checked before accepting HTTP traffic.

SQLite Audit must use:

`/data/audit.sqlite`

The persistent volume must be mounted at `/data`.

Exactly one application replica is permitted while SQLite Audit remains the persistence mechanism. Multiple replicas must not be enabled under this design.

## 8. Migration policy

Automatic migrations at application startup are prohibited.

Before any staging migration:
1. Confirm the target database identity.
2. Confirm the database is staging-only.
3. Verify a recoverable backup.
4. Review the migration and its forward recovery path.
5. Obtain separate Founder authorization for the migration operation.

Migration command documented by the runtime:

`npm run db:migrate:up`

Destructive rollback migrations must not be run against persistent data.

Recovery from failed migrations must use a separately reviewed forward corrective migration or a verified backup/restore procedure.

The financial ledger must remain immutable.

## 9. Application runtime configuration

Proposed service configuration:

- Source: approved staging branch.
- Build: `npm ci && npm run build`
- Start: `npm start`
- Health check: `/health`
- Replicas: exactly one.
- Persistent mount: `/data`.

The actual hosting platform configuration must be verified before deployment.

No deployment is authorized by this document.

## 10. Backup and recovery

Before persistent staging becomes operational, the following evidence is required:

- A backup of the dedicated staging database.
- A restore rehearsal into a separate disposable database.
- Verification of migration version after restore.
- Reconciliation of critical row counts.
- Verification of audit persistence.
- Documented recovery ownership and escalation path.
- A defined backup retention schedule.

A platform-provided backup feature alone is not sufficient evidence of recoverability.

No recovery operation may silently rewrite or delete posted financial history.

## 11. Operational acceptance tests

The following tests must pass before Private Staging can be declared ready:

| ID | Acceptance requirement |
|---|---|
| OPS-01 | Runtime rejects incomplete staging configuration. |
| OPS-02 | Production remains loopback-only. |
| OPS-03 | Staging and Production credentials are isolated. |
| OPS-04 | PostgreSQL TLS validates CA and DNS identity. |
| OPS-05 | OIDC callback exactly matches the configured public origin. |
| OPS-06 | Three independent 32-byte keys are verified. |
| OPS-07 | Audit SQLite uses persistent storage. |
| OPS-08 | Application runs with exactly one replica. |
| OPS-09 | Runtime role satisfies least-privilege and RLS requirements. |
| OPS-10 | Startup checks database connectivity before HTTP acceptance. |
| OPS-11 | No automatic migration occurs during startup. |
| OPS-12 | Backup restore is successfully rehearsed. |
| OPS-13 | HTTP shutdown drains before database resources close. |
| OPS-14 | Logs contain no secrets or sensitive customer information. |
| OPS-15 | Synthetic test data is used exclusively. |
| OPS-16 | Stop conditions and incident response ownership are documented. |

Existing runtime tests STG-01 through STG-10 remain applicable and must be retained as a separate technical acceptance set. OPS tests are additional operational evidence; their requirements are not to be reported as passed until executed and recorded.

## 12. Security and readiness gates

Private Staging must not be declared ready until the following are evidenced:

1. Dedicated staging OIDC configuration.
2. Approved hosting and data-residency decision.
3. External secret management.
4. Verified least-privilege PostgreSQL role.
5. Tenant isolation and RLS verification.
6. Route-by-route security audit coverage.
7. Session, CSRF, expiry and revocation tests.
8. Backup and restore rehearsal.
9. Monitoring and alert ownership.
10. Independent security review and remediation retest.

The security foundation recorded in the existing Phase 3 document does not itself establish Private Alpha readiness.

PR #143 remains Draft/Open/Unmerged and is not approved for merge by this document.

## 13. Cost control

RINOVYX must preserve its cost-minimization principle.

Requirements:
- Prefer free or low-cost services where technically safe.
- Avoid unnecessary fixed infrastructure costs.
- Do not purchase resources before the hosting provider and service requirements are approved.
- Track variable usage and storage costs.
- Do not treat estimated provider prices as confirmed quotations.
- Any paid plan or resource expansion requires a separate spending decision.

The cost target is minimum viable operating cost without weakening security, isolation, backup or recovery controls.

## 14. Stop conditions

The operation must stop if any of the following occurs:

- Production credentials or resources are detected in staging.
- Database TLS identity cannot be verified.
- OIDC callback or origin validation fails.
- Required secrets are missing or reused.
- Runtime database permissions exceed the approved role.
- Audit persistence is unavailable.
- Backup or recovery evidence is missing.
- More than one application replica is configured.
- Real customer data is introduced.
- A migration is attempted without separate authorization.
- A Provider or Agent becomes active without explicit approval.

## 15. Execution sequence

The intended sequence is:

1. Founder review of this document.
2. Technical review of the document against the repository.
3. Separate approval of the hosting provider and region.
4. Separate approval of resource provisioning and spending.
5. Isolated staging resource preparation.
6. Independent configuration and security verification.
7. Separate approval for staging database migration, if required.
8. Controlled deployment authorization.
9. Execution of acceptance tests using synthetic data.
10. Final integrated audit by Hanieh.
11. Founder decision on any subsequent release or activation.

Each step remains independently gated.

## 16. Authorization matrix

| Action | Current status |
|---|---|
| Prepare this document | Completed |
| Founder approval of document content | APPROVED |
| Technical review | Reviewed; readiness gates remain open |
| Register approved document in GitHub | Authorized by Founder |
| Select hosting provider | Pending |
| Purchase hosting | Not authorized |
| Provision service or volume | Not authorized |
| Create staging database | Not authorized |
| Configure external OIDC | Not authorized |
| Store live secrets | Not authorized |
| Run database migrations | Not authorized |
| Deploy staging runtime | Not authorized |
| Use real customer data | Prohibited |
| Activate Provider or Agent | Not authorized |
| Production release | Not authorized |

## 17. Final status

`RINOVYX-OPS-PRIVATE-STAGING-001 R0.5` is Founder-approved as a document.

Its technical and operational readiness gates remain open until supported by execution evidence.

It does not supersede the existing `RINOVYX-STAGING-RUNTIME-001 R0.1` runbook; the two documents serve complementary purposes.

**Document decision: FOUNDER-APPROVED.**

**Implementation decision: NOT AUTHORIZED.**

No infrastructure has been provisioned, no migration has been executed, and no deployment or release has been performed.
