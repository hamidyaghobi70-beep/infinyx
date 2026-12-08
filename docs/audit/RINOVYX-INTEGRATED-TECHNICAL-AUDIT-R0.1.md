# RINOVYX — Integrated Technical Audit R0.1

- Audit ID: RINOVYX-INTEGRATED-AUDIT-001
- Auditor: Hanieh
- Scope: PR #163 → PR #164 → PR #165 integrated code path
- Code review baseline: 6e64752c34ed2adf1207f8d9ce1ae588d75e21a1
- Verified code head: b2100b4ab21b0ddb2aafef4928455c49f9255f53
- CI run: 48115536564 (run #4393) — COMPLETED, 9/9 jobs successful
- Browser E2E run: 48115536423 (run #690) — COMPLETED, successful
- Status: PASS — integrated code verification complete; NOT READY FOR PILOT
- Environment: repository and disposable CI only
- Production status: NOT DEPLOYED

## 1. Executive result

The integrated RINOVYX V0.1 code path passed the completed CI matrix and latest-head RTL Browser E2E on verified code head b2100b4ab21b0ddb2aafef4928455c49f9255f53.

The reviewed scope includes the seller workflow, isolated platform-finance controls, tenant-scoped suspension guard, daily settlement closure, and automatic suspension worker. The worker's cross-tenant database capability is isolated behind a dedicated NOLOGIN group role; the tenant-facing application role is denied execution of all four worker functions, and the worker login has no direct financial-table read privileges.

The platform-finance payment verify/reject path requires fresh MFA assurance with approved ACR/AMR evidence. If the configured policy or assurance evidence is absent or cannot be established, the operation fails closed. This confirms the application-side enforcement gate; deployed identity-provider challenge behavior, claim issuance, policy configuration and finance-staff enrollment still require staging acceptance.

This is a code-scope audit only. It does not establish operational readiness. Staging, database migration execution, worker credential provisioning, scheduler activation, merge, release, deployment and real financial operations remain unapproved and unperformed.

## 2. Reviewed pull-request chain

1. PR #163 — RINOVYX V0.1 product completion. Open, Draft, Unmerged. Head: cbbdb7036ed232f5e79c533c3b2f6a1beec7e379.
2. PR #164 — merchant suspension guard across new commercial operations. Open, Draft, Unmerged. Head: 964ca132374d279173a7c35576003159ae64d7e0.
3. PR #165 — automatic daily settlement close and merchant suspension. Open, Draft, Unmerged. Verified code head: b2100b4ab21b0ddb2aafef4928455c49f9255f53.

The verified PR stack remains #163 → #164 → #165. PR #165 base is fix/rinovyx-suspension-growth-guard at exact base SHA 964ca132374d279173a7c35576003159ae64d7e0, matching PR #164 head. PR #165's current diff is limited to its own 15 files. All three PRs remain Draft/Open/Unmerged; no merge has occurred.

## 3. Scope and control findings

### 3.1 Commercial suspension enforcement

Suspended merchants cannot create new products, customers/leads, orders, campaigns, marketing plans, sales-assistant suggestions or follow-ups, and cannot perform protected commercial edits/restores. Existing records remain available for permitted fulfilment, cancellation, reporting, support, dispute and finance workflows.

The tenant-scoped PostgreSQL advisory lock is shared by suspension transitions and protected commercial writes. The guard executes in the tenant transaction before protected operations and returns HTTP 423 with the stable error merchant_services_suspended.

### 3.2 Daily settlement and suspension automation

- Daily statements close after the Tehran calendar day ends, at the 00:00 Asia/Tehran cutoff.
- Payable assessments are grouped by currency and minor-unit exponent.
- Only POSTED adjustments are allocated FIFO; allocation records are immutable and unused credit remains available.
- Statement close and its security audit event are atomic.
- Suspension runs after the close sweep.
- Any past payable assessment without a completed statement blocks suspension, both in candidate selection and inside the suspension database function.
- Only independently verified payments reduce the outstanding balance. Submitted evidence is not treated as verified payment.
- Open statements and whole-statement disputes fail closed.
- Suspension is idempotent; a later unpaid statement extends, never shortens, the minimum period.
- Reactivation remains a separate owner-authorized operation and requires both elapsed minimum time and verified payment of all undisputed overdue balances.
- Worker tenant/date failures are isolated; the process reports aggregate counters and exits non-zero if any job failed.

### 3.3 Cross-tenant worker privilege — corrected and verified

Finding: the original worker functions were SECURITY DEFINER functions owned by the cross-tenant finance executor and had EXECUTE granted to infinyx_app. Because the functions accept a tenant identifier, this exposed a cross-tenant operational capability to the general application database role.

Correction:
- Migration 040 creates a separate NOLOGIN, NOSUPERUSER, NOBYPASSRLS role: infinyx_rinovyx_worker.
- Migrations 040/041 grant the four cross-tenant worker functions only to that role and revoke public execution.
- infinyx_app receives no EXECUTE on those functions and is not a member of the worker role.
- The worker requires RINOVYX_WORKER_DATABASE_URL, separate from the API DATABASE_URL.
- The worker login is intended to be a member of infinyx_rinovyx_worker only, with no direct financial-table grants, SUPERUSER or BYPASSRLS.

PostgreSQL integration tests verify denial of all four worker functions to the API role, absence of direct financial table reads for the worker login, successful worker execution, daily close before suspension, and idempotent suspension behavior.

### 3.4 Independent platform-finance controls

- Tenant roles cannot verify or reject merchant payments.
- Payment verification/rejection is restricted to the independent platform-finance permission boundary.
- The code requires fresh MFA assurance and validates approved ACR/AMR evidence against the configured policy.
- Missing policy or unproven assurance fails closed.
- Changes to finance-staff identity/role state invalidate that staff member's active sessions.
- Staging verification of the real OIDC provider's MFA challenge and claims, approved policy configuration, and independent staff provisioning remain outstanding.

## 4. Verification evidence — verified code head

Verified code head: b2100b4ab21b0ddb2aafef4928455c49f9255f53

CI run #4393 (48115536564):
- Ubuntu Node 22: passed.
- Ubuntu Node 24: passed.
- Windows Node 22: passed.
- Windows Node 24: passed.
- macOS Node 22: passed.
- macOS Node 24: passed.
- PostgreSQL RLS Integration: passed.
- Keycloak OIDC + PostgreSQL BFF interoperability: passed.
- Dependency Security Audit: passed.

Result: 9/9 jobs successful; workflow conclusion: success.

Browser E2E run #690 (48115536423):
- RTL Browser E2E: passed.
- Chromium installation and browser test execution completed successfully on the verified code head.

The CI and Browser E2E workflows both completed successfully for the same verified code head. The audit-document refresh is documentation-only and does not change the reviewed application code.

## 5. Required before pilot

1. Obtain Founder approval for the commission rate and final calculation basis; runtime assessment correctly fails closed while no approved active rate exists.
2. Complete legal, tax and accounting review of merchant terms, refund/chargeback handling, suspension notices and disputes.
3. Decide whether the policy's daily reminders (18:00, 21:00 and 23:30 Tehran time) remain required. Reminder scheduling/dispatch is not implemented in this PR.
4. Select and approve the managed hosting provider, region and cost ceiling; provision an isolated private staging environment with synthetic data only.
5. Execute migrations 040/041 only after separate migration approval and target-database/backup review.
6. Provision a dedicated worker login and store its connection as RINOVYX_WORKER_DATABASE_URL; do not reuse the API database credential.
7. Configure the one-minute scheduler only after separate runtime activation approval; establish alerts, retry monitoring and retained logs.
8. Provision independent RINOVYX finance staff and role assignments through a reviewed administrative process; configure the approved OIDC MFA assurance policy and verify real provider challenge/claim behavior.
9. Complete staging acceptance for RLS, grants, concurrency, idempotency, audit atomicity, finance MFA, backup/restore and recovery.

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

PASS for the reviewed integrated code scope: the complete CI matrix (9/9) and latest-head Browser E2E are successful, the PR stack/base relationship is verified, and the worker privilege boundary and platform-finance authorization gates are covered by automated tests and code review.

NOT READY FOR PILOT until all Founder-controlled and operational items in Section 5 are completed and separately approved. All three PRs remain Draft/Open/Unmerged.
