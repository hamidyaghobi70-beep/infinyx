# RINOVYX — Release Readiness and Open Findings Register

- Document ID: RINOVYX-RELEASE-READINESS-001
- Revision: R0.1
- Status: CONSOLIDATED READ-ONLY REVIEW
- Code evidence baseline: a822257c4fd3bc3f119e199c0e299d393fc8fa1c
- Documentation branch: docs/rinovyx-documentation-reorganization
- Release decision: HOLD — no staging deployment or production release authorized.

## 1. Verified repository/CI facts

- PR #155 merged the Private Staging Runtime code and runbook.
- PR head and post-merge CI reported all 9/9 jobs successful; browser E2E runs were reported successful.
- PR #143 remains Open, Draft and Unmerged at the recorded review point; mergeable status is not approval.
- PR #143 had no formal review submitted at the recorded review point.
- PR #155 merge does not mean a staging environment was provisioned or deployed.
- No hosting project/service, volume, secrets, managed database, OIDC realm/client, DNS or production service was provisioned by the documented work.

## 2. Staging code readiness versus operational readiness

Code/runbook evidence includes authenticated app composition, OIDC BFF integration, PostgreSQL session authentication, CSRF and rate limiting, database connectivity check before HTTP acceptance, HTTP drain before Core/PostgreSQL shutdown, and no automatic migrations.

Still unproven or not provisioned:
- hosting provider, region, cost and service contract;
- isolated PostgreSQL staging, TLS CA and DNS identity;
- least-privilege runtime role and grants;
- OIDC realm/client, redirect URI and audience;
- independent 32-byte secrets and rotation procedure;
- one replica and persistent /data volume;
- backup and restore rehearsal;
- migration rehearsal and rollback/forward-fix runbook;
- route-wide authorization and cross-tenant negative coverage;
- monitoring, alerts, retention and incident response;
- operational acceptance and independent security review.

Synthetic data only is required for any future private staging.

## 3. Open findings

### Critical — Identity lifecycle/session invalidation
Lifecycle changes are not yet proven to invalidate all existing sessions across reactivation and races. See RINOVYX-SEC-IDENTITY-001.

### High — Runtime database privileges
CI role creation order can skip conditional grants; actual runtime privilege matrix is unverified. See RINOVYX-DB-SEC-001.

### High — Financial policy/code mismatch
Disputed/undisputed handling, suspension enforcement boundaries and manual-only operation need reconciliation. See RINOVYX-FIN-RECON-001.

### High — Destructive migration rollback
Migration 030 down path drops financial tables and ledger. Persistent rollback must use approved restore or forward-fix strategy.

### Medium — Rate-rule immutability
Migration 034 lacks database-level UPDATE/DELETE immutability guard.

### Medium — Ledger truncate protection
Append-only protections do not establish a TRUNCATE guard.

### Medium — Cross-tenant negative coverage
Existing RLS integration evidence does not prove all routes and resource-ID combinations are covered under the actual restricted runtime role.

## 4. Financial and legal readiness

No payment collection, custody, transfer or payout processor is present in the reviewed flow. The 5% rate and settlement/suspension policies remain subject to merchant contract, legal, tax and accounting review. No real financial operation is authorized.

## 5. Release gates

A limited private pilot must not proceed until:
1. Critical identity/session invalidation findings are fixed and race-tested.
2. Runtime role grants are least-privilege verified.
3. Tenant isolation and route authorization have negative tests.
4. Financial policy and code behavior match.
5. Migrations are rehearsed against disposable and recoverable environments.
6. Backup/restore is demonstrated.
7. OIDC, secrets, TLS, volume and monitoring are configured under explicit approval.
8. Independent review is completed against the exact candidate SHA.
9. Founder separately approves staging provisioning and later release/deployment.

## 6. Authorization boundary

This register is documentation and audit evidence only. It does not authorize merge of PR #143, provisioning, paid services, database migration, provider activation, production deployment or real financial operations.
