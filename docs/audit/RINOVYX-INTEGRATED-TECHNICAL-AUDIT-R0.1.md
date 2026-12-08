# RINOVYX — Integrated Technical Audit R0.1

- Audit ID: RINOVYX-INTEGRATED-AUDIT-001
- Auditor: Hanieh
- Scope: PR #163 → PR #164 → PR #165 integrated code path
- Code review baseline: 6e64752c34ed2adf1207f8d9ce1ae588d75e21a1
- Latest verification head: 35628708cdb79228d459a290678b78f32edff0a8
- Latest CI run: 48109024394 (run #4391)
- Latest Browser E2E run: 48109024412 (run #688)
- Status: CONDITIONAL PASS — two macOS matrix jobs remain queued and latest Browser E2E remains in progress; operational readiness not approved
- Environment: repository and disposable CI only
- Production status: NOT DEPLOYED

## 1. Executive result

The integrated RINOVYX V0.1 code path is technically coherent for the reviewed scope: authenticated store operations, commission assessment, daily settlement, independent finance verification, merchant suspension guards, automatic daily statement close and automatic suspension.

A cross-tenant worker privilege issue was found during this audit and corrected before final verification. The worker functions are now executable only by a dedicated NOLOGIN role, not by the tenant-facing application role. The worker process requires a separate database login URL.

This is not a production-readiness approval. Staging, database migration execution, worker credential provisioning, scheduler activation, merge, release, deployment and real financial operations remain unapproved and unperformed.

## 2. Reviewed pull-request chain

1. PR #163 — RINOVYX V0.1 product completion. Open, Draft, Unmerged.
2. PR #164 — merchant suspension guard across new commercial operations. Open, Draft, Unmerged. Its recorded CI and Browser E2E verification passed.
3. PR #165 — automatic daily settlement close and merchant suspension. Descendant of PR #164; keep merge order #163 → #164 → #165. Open, Draft, Unmerged.

The latest PR #165 verification is running against head 35628708cdb79228d459a290678b78f32edff0a8. The latest PR #163 and #164 metadata checks also confirm both remain Draft/Open/Unmerged. No PR in the chain has been merged.

## 3. Scope and control findings

### 3.1 Commercial suspension enforcement

Suspended merchants cannot create new products, customers/leads, orders, campaigns, marketing plans, sales-assistant suggestions or follow-ups, and cannot perform protected commercial edits/restores. Existing records remain available for permitted fulfilment, cancellation, reporting, support, dispute and finance workflows.

The tenant-scoped PostgreSQL advisory lock is shared by suspension transitions and protected commercial writes. HTTP responses use 423 with a stable suspension error.

### 3.2 Daily settlement and suspension automation

- Daily statements close at the 00:00 Asia/Tehran calendar-day cutoff.
- Payable assessments are grouped by currency and minor-unit exponent.
- Only POSTED adjustments are allocated FIFO; allocations are immutable and unused credit remains available.
- Statement close and its security audit event are atomic.
- Suspension runs after the close sweep.
- Any past payable assessment without a completed statement blocks suspension, both in candidate selection and inside the suspension database function.
- Only verified payments reduce the outstanding balance. Submitted evidence is not treated as verified payment.
- Open statements and whole-statement disputes fail closed.
- Suspension is idempotent; a later unpaid statement extends, never shortens, the minimum period.
- Reactivation remains a separate owner-authorized operation and requires both elapsed minimum time and verified payment of all undisputed overdue balances.

### 3.3 Cross-tenant worker privilege — corrected

Finding: the original worker functions were SECURITY DEFINER functions owned by the cross-tenant finance executor and had EXECUTE granted to infinyx_app. Because the functions accept a tenant identifier, this exposed a cross-tenant operational capability to the general application database role.

Correction:
- Migration 040 creates a separate NOLOGIN, NOSUPERUSER, NOBYPASSRLS role: infinyx_rinovyx_worker.
- Migrations 040/041 grant the four cross-tenant worker functions only to that role and revoke public execution.
- infinyx_app receives no EXECUTE on those functions and is not a member of the worker role.
- The worker requires RINOVYX_WORKER_DATABASE_URL, separate from the API DATABASE_URL.
- The worker login is intended to have membership in infinyx_rinovyx_worker only and no direct financial table grants.

PostgreSQL integration tests verify denial of all four worker functions to the API role, absence of direct financial table reads for the worker login, and successful worker execution.

## 4. Verification evidence — latest head

Latest verification head: 35628708cdb79228d459a290678b78f32edff0a8

CI run #4391 (48109024394):
- PostgreSQL RLS integration: 5 test files, 46/46 tests passed.
- Dependency security audit: passed.
- Ubuntu Node 22 and Node 24: passed.
- Windows Node 22 and Node 24: passed.
- Keycloak OIDC + PostgreSQL BFF interoperability: passed.
- macOS Node 22 and Node 24: queued; no result yet.

Browser E2E run #688 (48109024412):
- Workflow remains in progress.
- Repository checkout is in progress; Chromium installation and the RTL Browser E2E test step have not completed.
- Browser E2E passed on the preceding code head, but that result is not substituted for the latest-head run.

The latest CI matrix and latest Browser E2E have not completed; therefore this audit remains conditional. No complete-matrix or latest-head E2E pass is claimed.

## 5. Required before pilot

1. Complete the remaining macOS Node 22/24 and latest-head Browser E2E jobs.
2. Obtain Founder approval for the commission rate and any final calculation terms; runtime assessment correctly fails closed while no approved active rate exists.
3. Complete legal, tax and accounting review of merchant terms, refund/chargeback handling, suspension notices and disputes.
4. Decide whether the policy's daily reminders (18:00, 21:00 and 23:30 Tehran time) remain required. Reminder scheduling/dispatch is not implemented in this PR.
5. Select and approve the managed hosting provider, region and cost ceiling; provision an isolated private staging environment with synthetic data only.
6. Execute migrations 040/041 only after separate migration approval and target-database/backup review.
7. Provision a dedicated worker login and store its connection as RINOVYX_WORKER_DATABASE_URL; do not reuse the API database credential.
8. Configure the one-minute scheduler only after separate runtime activation approval; establish alerts, retry monitoring and retained logs.
9. Provision independent RINOVYX finance staff and role assignments through a reviewed administrative process; configure the approved OIDC MFA assurance policy and verify bank-reconciliation controls.
10. Complete staging acceptance for RLS, grants, concurrency, idempotency, audit atomicity, backup/restore and recovery.

## 6. Explicit non-approval boundary

This audit does not authorize:
- Merge of PR #163, #164 or #165.
- Migration execution in staging or production.
- Provisioning or rotation of database credentials.
- Scheduler/worker activation.
- Hosting, DNS, OIDC provider or external messaging/payment provider connection.
- Staff provisioning or real financial operation.
- Release, public launch or deployment.

## 7. Final disposition

CONDITIONAL PASS for the reviewed code scope, pending completion of the latest CI matrix and latest-head Browser E2E. NOT READY FOR PILOT until the operational and Founder-controlled items in Section 5 are completed and separately approved.
