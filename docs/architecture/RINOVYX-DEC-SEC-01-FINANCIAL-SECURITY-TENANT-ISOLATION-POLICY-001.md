# RINOVYX — DEC-SEC-01 Financial Security, Tenant Isolation and Data Protection
**ID:** RINOVYX-DEC-SEC-01 | **Revision:** R0.1.0  
**Status:** FOUNDER APPROVED — POLICY/ARCHITECTURE ONLY  
**Scope:** V0.1 policy and architecture proposal; security assurance remains unverified.

> This proposal does not authorize code changes, database migrations, role/grant/RLS changes, secret provisioning, provider connection, production exposure, security testing against live customer data, worker activation, publication, merge, release or deployment.

## 1. Objective and security invariants

Protect store, subscription, AI usage/cost, commission, invoice, payment and audit data against cross-tenant access, privilege escalation, tampering, replay, accidental disclosure and operational misuse.

Mandatory invariants:
- Deny by default. An authenticated identity alone is not permission to access a store.
- Resolve active membership and permissions server-side; derive tenant scope from the verified principal, never trust a client-supplied tenant/store ID as authority.
- Every tenant-owned read and write is tenant-scoped at both application/repository boundaries and, where supported, database policy boundaries.
- Subscription, AI Usage/Cost and Commission remain separate domains with least-privilege service capabilities.
- Posted financial history is append-only; corrections are separate linked records and privileged actions are attributable.
- Platform operations use a distinct privileged identity and explicit authorization path, not an ordinary store membership.
- Secrets, credentials, payment data and sensitive prompt/customer content must not leak through logs, errors, analytics or support tools.
- Security controls must be demonstrated with negative tests and production-equivalent database roles; schema/table presence alone is not proof.

## 2. Identity, membership and authorization

- Authenticate the actor, load active memberships from trusted storage, evaluate role and scoped permissions, then derive the effective tenant context.
- Treat tenant/store IDs supplied in URLs or request bodies as resource selectors only; verify membership and resource ownership on every request.
- Bind tenant context to the transaction/request lifecycle. Reject missing, conflicting, stale or ambiguous tenant context.
- Re-check authorization at service and repository boundaries for sensitive operations; do not rely only on route middleware.
- Use explicit permissions for financial read, statement access, payment submission, verification, adjustment, refund, agreement/rate changes and platform administration.
- Apply step-up authentication/MFA to privileged finance actions, sensitive exports, permission changes and manual financial corrections.
- Prevent privilege escalation through role changes, invitation flows, stale sessions, membership revocation and confused-deputy service calls.

## 3. Database isolation and integrity

- Inventory every tenant-owned table, view, materialized view, function, trigger, partition and background-job query.
- Apply row-level security to tenant-owned tables where supported; use both ENABLE and FORCE where appropriate, and verify policies for SELECT/INSERT/UPDATE/DELETE.
- Use a non-owner application database role without BYPASSRLS. Separate migration/owner credentials from runtime credentials.
- Establish transaction-local tenant context safely for pooled connections; ensure rollback/commit and connection reuse cannot leak prior tenant context.
- Require tenant predicates in repository operations even when RLS is present; RLS is defense in depth, not a substitute for application authorization.
- Add database constraints for tenant/resource consistency, unique idempotency identities, immutable posted ledger entries and valid foreign-key ownership.
- Audit SECURITY DEFINER functions, views, triggers and privileged procedures for tenant-context bypass.
- Verify grants, policies, ownership, schema equivalence, backup readiness and restore behavior; a readiness guard that checks table presence is insufficient.

## 4. Domain and service boundaries

- Subscription services may manage plan entitlements and subscription invoices, but must not post commission entries or mutate AI usage records.
- AI Usage may reserve/settle AI credits and record provider costs, but must not alter subscription invoices, commission obligations or seller payment receipts.
- Commission services may assess and reconcile commission under approved agreements, but must not change subscription entitlements or AI balances.
- Payment ingress validates provider evidence and routes it to the owning domain; it cannot directly grant entitlements or post unrelated ledger entries.
- Reporting receives narrowly scoped read-only projections; exports require explicit tenant scope and permission.
- Background jobs must carry a verified service identity and explicit tenant context; no global scan may perform tenant mutations without a separately reviewed platform capability.

## 5. Platform finance and privileged access

- Keep platform-finance identity and routes separate from store principals and tenant-scoped operations.
- Use least privilege, MFA, short-lived elevation where available, and separate read, review, approve and execute capabilities.
- Require reason codes and evidence references for manual corrections, payment verification/rejection, agreement changes and access grants.
- Apply dual control to high-impact actions such as financial adjustments, payout approval, sensitive exports and permission administration where operationally feasible.
- Log actor, effective role, tenant/resource, action, before/after references, reason, timestamp and correlation ID without logging secrets or full sensitive payloads.
- Review privileged access periodically and revoke access promptly when role or employment/contract status changes.

## 6. Provider callbacks, secrets and external integrations

- Store provider credentials only in approved secret storage; separate test and production credentials and restrict access by service identity.
- Verify webhook signatures using provider-documented algorithms, enforce timestamp/replay windows where supported, and bind each event to a known merchant account and stored request/invoice.
- Deduplicate provider events using durable provider event identity and idempotent processing; never trust tenant IDs supplied by callback payloads.
- Rotate credentials, support revocation, and avoid placing secrets in source control, client bundles, error messages or telemetry.
- Restrict outbound destinations and integration permissions to approved providers and minimum required scopes.

## 7. Data protection, privacy and retention

- Encrypt traffic in transit and use managed encryption at rest for databases, backups and object storage.
- Minimize collection and retention of payment details, customer identifiers, prompts and model responses; avoid storing full card data.
- Redact or tokenize sensitive fields in logs, traces, analytics, support exports and error reporting.
- Define data classification, access, retention and deletion schedules for each financial and AI data class, subject to legal/accounting retention duties.
- Keep financial evidence and immutable ledger records intact where legally required while minimizing unnecessary customer content retention.
- Define data residency and cross-border processing constraints before selecting or connecting an AI/payment provider.

## 8. Monitoring, incident response and resilience

- Alert on cross-tenant authorization denials, unusual exports, privilege changes, repeated MFA failures, webhook signature failures, RLS errors and unexpected ledger mutations.
- Maintain tamper-evident audit logs with restricted access and documented retention.
- Establish incident severity, containment, credential revocation, evidence preservation, notification and recovery procedures before production exposure.
- Test backup restoration and verify that restored financial records preserve referential integrity, tenant isolation and append-only history.
- Security incidents must not be silently repaired by editing posted financial records; use linked corrections and preserve incident evidence.

## 9. Acceptance gates before production

1. Complete tenant-data inventory and threat model covering API, repository, database, jobs, callbacks, reporting and platform operations.
2. Demonstrate cross-tenant negative tests for every sensitive resource and operation, including guessed IDs, stale membership, conflicting tenant context and background jobs.
3. Verify RLS policies and grants using the actual runtime database role; prove the role cannot bypass RLS or access another tenant.
4. Test pooled-connection tenant-context reset and transaction rollback behavior.
5. Test service capability boundaries and ensure no domain can mutate another domain's ledger.
6. Test webhook signature validation, replay rejection and duplicate-event idempotency.
7. Verify secret redaction, encryption configuration, backup restore and privileged-action audit trails.
8. Complete legal review of retention, privacy notices, data residency and provider processing terms.
9. Obtain independent security review and resolve all critical/high findings before production exposure.

## 10. Existing evidence and unresolved gaps

Current FIN-009 evidence indicates authenticated principals, active membership lookup, transaction-scoped tenant context and tenant-scoped queries in existing tenant operations. The payment-receipt migration enables and forces RLS and makes receipt events immutable. Platform finance routes are separate, use narrow permissions and require fresh MFA for payment verification/rejection.

However, current schema-readiness checks only verify required table presence; they do not establish grants, complete RLS correctness, schema equivalence, backup readiness or production correctness. Full table-by-table RLS/grant verification, negative cross-tenant tests, pooled-connection tests, platform privilege review, secret-management verification, incident response and independent security assurance remain unproven. Therefore the security posture must not be represented as production-certified.

## 11. Founder decision

**APPROVE:** approve sections 1–9 as V0.1 security and tenant-isolation policy, with all acceptance gates mandatory before production exposure.  
**REVISE:** provide replacement policy wording.  
**HOLD:** leave the proposal pending and block dependent security implementation decisions.

**Decision status: APPROVED by Founder on 2026-12-10 — POLICY/ARCHITECTURE ONLY.**

## 12. Founder approval record

Founder approved DEC-SEC-01 on 2026-12-10. Approval confirms identity- and active-membership-based access, least privilege, tenant isolation across application/repository/database layers with negative tests, separation of Subscription/AI Usage/Commission capabilities, and auditable privileged operations and financial corrections.

All production acceptance gates in this proposal remain mandatory. Approval is policy/architecture only and does not authorize code changes, migrations, RLS/grant changes, provider connections, access to live customer data, production exposure or operational activation.
