# RINOVYX — Private Staging Readiness Matrix

- Document ID: RINOVYX-STAGING-READINESS-001
- Revision: R0.1
- Status: READ-ONLY READINESS ASSESSMENT
- Evidence baseline: merged runtime commit `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`
- Related approved document: `RINOVYX-OPS-PRIVATE-STAGING-001-R0.5.md`
- Decision: **HOLD — staging is not provisioned, tested end-to-end or authorized for deployment.**

## 1. Purpose and interpretation

This matrix separates repository/code readiness, documented operational procedures, externally provisioned resources and executed acceptance evidence. A passing CI run does not prove a live staging environment exists. A registered runbook does not prove its steps have been executed.

## 2. Verified repository evidence

| Area | Evidence observed | Status |
|---|---|---|
| Private-staging runtime composition | Conditional authenticated app composition and staging configuration in merged PR #155 | Code present |
| Authentication/session architecture | OIDC BFF and PostgreSQL-backed session paths wired in the reviewed composition | Code present; live OIDC not verified |
| CSRF and rate limiting | Middleware/store integration present in reviewed code | Code present; live configuration not verified |
| Database readiness | DB connectivity checked before HTTP acceptance | Code present; live DB not provisioned |
| Shutdown | HTTP drain precedes Core/PostgreSQL shutdown | Code present |
| Migrations | No automatic startup migration | Code/runbook present; execution not authorized |
| CI | PR and post-merge CI reported 9/9 successful; browser E2E successful for recorded runs | CI evidence only |
| Operations runbook | R0.5 registered and Founder-approved as a document | Document approved; implementation not authorized |

## 3. Provisioning and configuration gates

| Gate | Required evidence | Current status |
|---|---|---|
| Hosting provider, region, project and cost | Provider selection, approved budget and resource inventory | NOT PROVISIONED |
| Isolated PostgreSQL staging | Dedicated database identity, TLS CA and DNS identity verification | NOT PROVISIONED |
| Runtime DB role | Least-privilege grants verified against exact application queries | NOT VERIFIED |
| OIDC realm/client | Issuer, client, audience, redirect URI and test identities | NOT PROVISIONED |
| Secrets | Three independent 32-byte Base64 secrets, secure injection and rotation plan | NOT PROVISIONED |
| Persistent storage | One replica and persistent `/data` volume | NOT PROVISIONED |
| DNS and public origin | Exact origin and callback alignment | NOT CONFIGURED |
| Monitoring and alerting | Health, errors, database, outbox backlog and resource alerts | NOT CONFIGURED |
| Backup/restore | Successful backup and isolated restore rehearsal | NOT EXECUTED |
| Incident response | Operator access, escalation, recovery and evidence retention | NOT ACCEPTED |

## 4. Test and acceptance gates

| Gate | Required evidence | Current status |
|---|---|---|
| STG-01..STG-10 | Runbook acceptance tests against isolated staging | NOT EXECUTED |
| OPS-01..OPS-16 | Operational acceptance and evidence capture | NOT EXECUTED |
| Tenant isolation | Restricted non-superuser role and cross-tenant negative tests | PARTIAL CI EVIDENCE; LIVE ROLE UNVERIFIED |
| OIDC lifecycle | Login, callback, logout, expiry and revocation tests with real test realm | NOT EXECUTED |
| Runtime role grants | Query-by-query least-privilege verification | OPEN FINDING |
| Backup/restore | Restore from backup and application integrity verification | NOT EXECUTED |
| Migration rehearsal | Disposable DB rehearsal, backup gate and forward-fix recovery plan | NOT EXECUTED |
| Route-wide security | Independent authorization/IDOR review at exact candidate SHA | NOT COMPLETE |
| Identity revocation | Lifecycle generation/outbox invalidation and race tests | CRITICAL OPEN FINDING |
| Financial workflows | Policy/code reconciliation and contract/legal/accounting review | OPEN; REAL FINANCIAL EXECUTION NOT AUTHORIZED |

## 5. Stop conditions

Do not proceed if any of the following applies:
- runtime role uses superuser or RLS bypass;
- database TLS identity or OIDC callback/audience is ambiguous;
- secrets are reused, weak, exposed or stored in source control;
- more than one replica is used with local SQLite audit storage;
- persistent storage or backup/restore is not proven;
- migrations are attempted without explicit authorization and a recoverable backup;
- identity revocation or tenant-isolation tests fail;
- monitoring or incident response is absent;
- real customer data or financial activity would be used in the private test.

## 6. Authorization boundary

This assessment does not authorize provider purchase, hosting/database/OIDC provisioning, secrets creation, DNS changes, migrations, deployment, real customer data, Provider/Agent activation, external messaging, real financial operations, PR #143 merge or production release.

## 7. Next controlled work

Continue with read-only repository review and local/free CI improvements. Close the identity/session invalidation and runtime-role design findings before requesting staging provisioning. Any external resource creation, migration or deployment requires separate explicit Founder authorization.

## 8. Source records

- PR #155: merged Private Staging Runtime implementation and runbook.
- Runbook R0.5: `docs/rinovyx/04-operations/RINOVYX-OPS-PRIVATE-STAGING-001-R0.5.md`.
- Identity remediation design: `02-architecture/RINOVYX-IDENTITY-SESSION-REVOCATION-REMEDIATION-DESIGN-R0.1.md`.
- Runtime DB review: `02-architecture/RINOVYX-DATABASE-RUNTIME-LEAST-PRIVILEGE-REVIEW-R0.1.md`.
- Consolidated findings: `08-audits/RINOVYX-RELEASE-READINESS-AND-OPEN-FINDINGS-R0.1.md`.
