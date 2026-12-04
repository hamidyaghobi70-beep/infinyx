# Post-Core Security Readiness Assessment — 2026-12-05

**Assessment type:** Repository-based, read-only security review plus documentation proposal  
**Reviewed baseline:** `release/core-engine-b01-baseline` at `b51ddb532cf8a8ad7a1b0d44caaa796a6302b49b`  
**Status:** NOT SECURITY-APPROVED; PRIVATE LOCAL VALIDATION ONLY  
**Code changes in this assessment:** None

## 1. Executive summary

The current release baseline is a useful local architecture-validation milestone. It is not an authenticated administrative application and is not ready for public exposure, sensitive workloads, or production use.

The dashboard is a static status page. Its green indicator reflects a successful response from `GET /health`; that endpoint reports process liveness only. It does not establish authentication, authorization, database health, module readiness, or overall security.

The HTTP application currently exposes the dashboard, the liveness endpoint, and a generic 404 handler. No login, identity provider, session management, role enforcement, tenant isolation, or protected dashboard API is present. The disabled login control is therefore correct and must remain disabled until a real server-enforced identity and authorization design is implemented and reviewed.

## 2. Verified baseline observations

| Area | Repository evidence | Assessment |
|---|---|---|
| Network binding | `src/core/config.ts` defaults `HOST` to `127.0.0.1`; README repeats loopback default | Keep loopback-only for local validation |
| Dashboard | `public/index.html` fetches only `/health`; it explicitly says authentication is not implemented | Status UI only; not a login portal |
| HTTP routes | `src/api/app.ts` serves `/` and `/health`, then returns 404 | No business/admin API currently exposed |
| Request limits | JSON body limit is 100 KB; process-local rate limiter is configured | Useful baseline controls, not distributed abuse protection |
| Authentication | No authentication middleware or identity integration is registered in the current app | NOT IMPLEMENTED |
| Authorization | No user/role/tenant authorization boundary is registered in the current app | NOT IMPLEMENTED |
| Sessions | No session lifecycle, logout, idle timeout, or absolute timeout implementation is registered | NOT IMPLEMENTED |
| Audit persistence | `src/server.ts` creates the Private Alpha Core using `AUDIT_DB_PATH`; `private-alpha-core.ts` wires `SQLiteAuditPersistence` | SQLite audit storage exists in this baseline; operational readiness remains open |
| Audit protection | F-01 operator-readiness document states plaintext storage, no tamper-proof guarantee, and one owning process only | Do not treat the local file as tamper-proof or production-grade |
| CI | Workflow includes typecheck, build, unit/API tests, runtime smoke test, process tests, and npm audit with a high-severity threshold | Good verification foundation; a green pipeline is not a security approval |

## 3. Documentation inconsistencies to resolve

The current documents do not fully describe the same runtime state:

1. `README.md` and `docs/releases/private-alpha-v0.1.0.md` state that no database or persistence adapter is configured.
2. The current server composition requires an absolute `AUDIT_DB_PATH` and constructs `SQLiteAuditPersistence` before starting the HTTP server.
3. `docs/engineering/f01-sqlite-private-alpha-operator-readiness.md` still names a Linux host path as the Founder-selected target, while the local Termux validation used `$HOME/.local/share/infinyx-private-alpha/audit.sqlite`. The operator profile itself remains marked draft / not approved.

These statements should be reconciled in a separately reviewed documentation change. The Termux path is evidence of a local test choice, not approval of a general deployment profile. No path, retention policy, backup schedule, ownership model, or recovery objective is approved by this assessment.

## 4. Security gaps and required gates

### Gate A — Local runtime and data handling

- Keep the server bound to `127.0.0.1`; do not use `0.0.0.0`, public tunnels, or public deployment.
- Keep the dashboard clearly labeled as unauthenticated local status UI.
- Do not enter sensitive personal, financial, credential, or production data.
- Approve the SQLite operator profile before relying on audit data: owner and permissions, filesystem, backup/restore, retention, access, free-space monitoring, and recovery ownership.
- Test graceful shutdown and restart behavior; never delete or replace the audit database as a routine troubleshooting step.
- Add a readiness signal only if it is explicitly distinguished from the existing liveness endpoint and reports only verified dependencies.

### Gate B — Identity and access-control design

Before writing authentication code, document and review:

- The intended operator population and whether this remains a single-device, single-owner tool.
- A vetted authentication approach appropriate to that deployment model; avoid inventing a custom password/session protocol.
- Server-side authorization on every protected API route. Hiding buttons in the browser is not access control.
- Session/token generation, secure transport assumptions, storage, rotation, logout invalidation, inactivity timeout, and absolute lifetime.
- CSRF protections if browser cookies are used.
- Secret storage and rotation, credential redaction, and account-recovery boundaries.
- Negative tests proving unauthenticated and unauthorized requests cannot read or change protected resources.

No authentication mechanism, account model, credentials, or privileged role is selected by this assessment.

### Gate C — Independent verification

Before any use beyond local architecture validation:

- Threat model the actual deployment and data flows.
- Review authentication, authorization, session handling, and access-control tests.
- Review SQLite permissions, backup/restore, recovery, and data-retention controls.
- Review dependency and lockfile findings, secret scanning, logging redaction, and abuse controls.
- Obtain an independent security review of the exact candidate commit.
- Require explicit Founder approval for any release or deployment decision.

## 5. Recommended sequence after Core

1. **Close the evidence gap:** reconcile the README/release/F-01 persistence statements and capture exact-head test evidence.
2. **Finish local operational readiness:** approve the single-device SQLite operator profile and verify restore/recovery procedures.
3. **Approve an identity architecture:** decide the actual operator model and review a vetted authentication design before implementation.
4. **Implement only the approved identity slice:** server-enforced authentication and authorization, with negative tests; keep the dashboard local-only.
5. **Add useful dashboard views only after protected APIs exist:** show real, authorized service and audit metadata; do not simulate capabilities.
6. **Run an independent review:** no public exposure or sensitive workloads until all gates are satisfied.

## 6. Scope and non-authorization

This document is an evidence-based readiness assessment, not a penetration test, formal security audit, or claim that the system is secure.

This change is documentation-only. It does not modify Core Engine behavior, authentication, authorization, database behavior, secrets, network binding, deployment, repository visibility, or any held PR. It does not authorize public exposure, production use, or a release. Any implementation that changes identity, access, persistence, or operational security requires a separately scoped review and explicit approval.

## 7. References

- `src/api/app.ts`
- `src/server.ts`
- `src/core/config.ts`
- `src/core/private-alpha-core.ts`
- `src/core/audit-persistence.ts`
- `docs/security/security-baseline.md`
- `docs/releases/private-alpha-v0.1.0.md`
- `docs/engineering/f01-sqlite-private-alpha-operator-readiness.md`
- OWASP ASVS 5.0 session-management requirements: https://github.com/OWASP/ASVS/blob/master/5.0/docs_en/OWASP_Application_Security_Verification_Standard_5.0.0_en.xml
