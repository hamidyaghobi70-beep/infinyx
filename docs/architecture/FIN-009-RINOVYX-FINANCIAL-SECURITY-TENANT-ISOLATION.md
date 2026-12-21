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

## Repository implementation status (R0.1.1)

Existing tenant operations use an authenticated principal, active membership lookup, transaction-scoped tenant context and tenant-scoped queries. The commission route delegates through the authorized tenant-operation boundary. The payment-receipt migration enables and forces RLS and makes receipt events immutable. Platform finance is deliberately separate from tenant context, uses narrow platform permissions and requires fresh MFA for payment verification/rejection.

The schema-readiness guard only checks required table presence. Its own source comment states that it does not prove grants, RLS policies, schema equivalence, backup readiness or production data correctness. Consequently, source-level tenant controls are positive evidence, but database-role/RLS correctness and live deployment configuration still require separate verification and negative cross-tenant tests.


## Security policy addendum — DEC-SEC-01 (R0.1.2)

A separate Founder-review proposal is registered at `docs/architecture/RINOVYX-DEC-SEC-01-FINANCIAL-SECURITY-TENANT-ISOLATION-POLICY-001.md`. It expands the security baseline into mandatory controls for server-derived tenant scope, least-privilege service capabilities, database RLS/grants, pooled-connection isolation, platform-finance elevation, callback authenticity/replay protection, secret handling, data minimization, incident response and production acceptance gates.

**Status:** FOUNDER APPROVED — POLICY/ARCHITECTURE ONLY. Production security assurance remains pending mandatory acceptance evidence. Existing source evidence is not production security certification. Table-by-table RLS/grant verification, negative cross-tenant tests, connection-pool isolation tests, backup/restore verification and independent security review remain open.

No role/grant/RLS change, secret provisioning, provider connection, schema change, production exposure or implementation is authorized.


## Founder decision record — DEC-SEC-01 (2026-12-10)

Founder approved the V0.1 financial security and tenant-isolation policy: identity and active-membership-based authorization, least privilege, tenant isolation at application/repository/database layers proven by negative tests, separate access and financial-operation boundaries for Subscription/AI Usage/Commission, and auditable privileged operations and financial corrections.

Approval is policy/architecture only. Code changes, migrations, RLS/grant changes, provider connections, access to live data, publication and operational activation remain unauthorized. Approval does not certify production security; all acceptance gates remain open until independently evidenced.
