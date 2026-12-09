# FIN-009 — Financial Security & Tenant Isolation
**ID:** RINOVYX-FIN-009 | **Revision:** R0.1.0 | **Status:** DRAFT — DESIGN ONLY — RELEASE HOLD

## Purpose
Define security boundaries for tenant-owned commercial and financial data.

## Identity and tenant resolution
Authenticate actor, resolve memberships server-side, verify active membership and role, then derive store scope. Client-supplied store IDs are selectors only and must be checked against membership. Every repository operation includes tenant scope.

## Service principals
Each domain service receives narrow capabilities. Payment ingress submits authenticated provider evidence but cannot directly activate subscriptions or post commission settlement. AI Usage reserves/commits AI credits but cannot alter subscription invoices or commission obligations. Reporting is read-only across approved projections.

## Protections
- Enforce authorization at API and repository boundaries.
- Consider database RLS as defense in depth after threat-model review.
- Keep provider secrets in approved secret storage; never expose to tenants.
- Minimize payment data and redact sensitive logs.
- Rate-limit sensitive endpoints and protect against replay.
- Verify webhook signatures and bind events to merchant account/invoice.
- Audit privileged access, policy changes and manual corrections.
- Apply retention/deletion rules without corrupting financial evidence.

## Threat cases
Cross-tenant object reference, forged store ID, staff privilege escalation, replayed webhook, forged callback, leaked provider secret, duplicate commission assessment, AI quota race, unauthorized ledger correction and overbroad reporting.

## Acceptance
Cross-tenant tests deny unauthorized reads/writes; principals cannot cross domain boundaries; webhook replay is idempotent; secrets are absent from logs; privileged corrections are traceable.

## Open decisions
Role matrix, RLS policy, secret manager, threat model, retention, data residency, incident response and security assurance require review and approval.

## Non-authorization
No role/grant/RLS change, secret provisioning, provider connection, schema change or production exposure is authorized.