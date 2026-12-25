> **HISTORICAL AUDIT — SUPERSEDED PAYMENT MODEL (2026-12-20).** This 2026-12-09 audit records the earlier seller-remitted commission architecture. Its findings remain historical evidence, but its direct-settlement, seller receipt, daily statement and suspension assumptions must not be applied to the current buyer-deposit model. Current contract: `docs/architecture/RINOVYX-V1-COMMISSION-REVENUE-RECONCILIATION-CONTRACT.md`.

> **SUPERSEDED — historical reference only (2026-12-23).** This document describes the retired seller-paid commission / receivable / statement / settlement / suspension / dispute / adjustment model. It is not an active V1 product or implementation contract. The controlling model is the buyer-paid 7% platform deposit, recognized as RINOVYX revenue only after actual receipt is verified and `deposit_verified` is committed; the seller independently receives the remaining 93% directly from the buyer. Current finance operations are buyer-deposit verification and separately authorized platform-share refunds/revenue reversals. Do not revive the seller-remittance model from this historical document. See `docs/RINOVYX-V1-ENGINEERING-HANDOFF.md` and `docs/finance/RINOVYX-AUTOMATED-ACCOUNTING-AND-SETTLEMENT-DESIGN-001.md`.


# RINOVYX Commission, Settlement and Suspension Integration Audit 001

- Date: 2026-12-09
- Branch: `feature/rinovyx-v0.1-product-completion`
- Reviewed HEAD: `a25a688f3d2be7b200b34afe68164f9f5e823e3c`
- Pull request: #163 (OPEN / DRAFT / NOT MERGED)
- Review type: read-only source and test inspection
- Approval status: NOT APPROVED FOR RELEASE
- Implementation status: findings recorded; no production code changed by this audit

## Scope

Reviewed the commission assessment and daily close paths, payment submission and platform verification boundaries, suspension and reactivation paths, tenant authorization entry point, order/store APIs, relevant migrations, and the current CI workflow state.

## Verified controls

1. Commission assessment is limited to fulfilled, campaign-attributed orders and requires an explicit seller payment-confirmation assertion. It fails closed when no effective commission rate is configured. Merchant self-service rate changes return unavailable.
2. Daily settlement groups by Tehran calendar date and currency. Assessment and close share a tenant/date advisory lock. Closed statements are not silently amended by later assessments.
3. Payment submission requires a positive integer amount, currency, and idempotency key. Reuse of a key with different request data is rejected. A pending submission blocks a second pending submission for that statement.
4. Payment verification and rejection are exposed through the platform finance router, not tenant-level legacy routes. Fresh MFA is required for verify/reject. The database functions independently check platform staff status and permission.
5. The payment submitter is stored. Verification and rejection fail closed when the submitter is unknown or equals the acting verifier/reviewer. Migration 037 adds a submitter/verifier separation constraint.
6. Verified payments update statement state and append a ledger entry in the same database transaction. The ledger is protected against update/delete by its trigger.
7. Suspension start derives eligibility and cutoff from persisted statements, not caller-provided dates. It refuses to proceed while statements are open or disputed, anchors the minimum suspension period to the latest unpaid statement cutoff, and has a unique active-suspension guard.
8. Reactivation requires both elapsed minimum suspension time and no remaining undisputed unpaid statements. The policy helper uses an elapsed 24-hour minimum from the Tehran settlement cutoff.
9. Dispute approval does not itself change the financial ledger. Financial adjustment follows a separate propose/approve/post lifecycle; only posting appends the ledger adjustment.

## Findings requiring completion

### F-01 — Merchant suspension is not enforced at the shared tenant-operation boundary
**Severity: BLOCKER**

The suspension router can create and lift suspension records, but the shared `runAuthorizedTenantOperation` path and the inspected store/order routers do not check for an active merchant suspension. As a result, the repository evidence does not establish that a suspended merchant is prevented from continuing normal commercial writes. A persisted suspension record alone is not an enforcement boundary.

Required follow-up:
- Define the exact operations blocked during suspension (at minimum order/product/customer/marketing mutations and customer-facing sales actions).
- Preserve access to settlement reads, payment submission, dispute handling, and reactivation so the merchant can resolve the debt.
- Enforce the rule centrally or through a single mandatory authorization guard, not scattered UI checks.
- Add PostgreSQL-backed integration tests proving blocked writes and allowed debt-resolution operations for the same suspended tenant.

### F-02 — Suspension is manual; no automatic 24-hour enforcement worker exists
**Severity: BLOCKER for automatic policy; not a blocker if Founder explicitly accepts manual operations for V0.1**

The suspension router documentation explicitly states that no scheduler or background worker is started. The current code exposes a manual start command. This does not implement automatic suspension at the end of the payment window.

Required follow-up:
- Decide whether V0.1 requires automatic suspension or a documented manual operations process.
- If automatic: implement a durable, idempotent scheduled job/outbox workflow with retry safety, audit evidence, and no duplicate active suspensions.
- Do not activate a scheduler or external provider without separate operational authorization.

### F-03 — Current API tests do not prove the full database lifecycle
**Severity: HIGH**

The inspected commission and suspension router tests are primarily boundary tests using an intentionally unavailable database. They prove input/authentication/fail-closed responses, but do not prove real transaction behavior for partial payment, exact remaining balance, concurrent verification, suspension start/reactivation, or dispute interaction.

Required follow-up:
- Add PostgreSQL integration coverage for full settlement lifecycle and race conditions.
- Include unknown legacy submitter, submitter/verifier collision, repeated idempotency key, duplicate concurrent verification, disputed balance, and reactivation before/after the 24-hour threshold.

### F-04 — Partial payment is not supported by the current submission contract
**Severity: MEDIUM / policy confirmation required**

The tenant payment-submission route requires the submitted amount to equal the entire undisputed outstanding balance. Platform verification also checks the exact remaining amount. This is internally consistent for full-balance-only settlement, but the product policy must explicitly confirm that partial payments are not allowed.

## CI snapshot for reviewed HEAD

- RINOVYX Browser E2E: SUCCESS.
- Dependency Security Audit: SUCCESS.
- PostgreSQL RLS Integration: SUCCESS.
- Keycloak OIDC / PostgreSQL BFF interoperability: SUCCESS.
- Ubuntu and Windows verification jobs on Node 22 and 24: SUCCESS.
- macOS Node 24: SUCCESS.
- macOS Node 22: QUEUED at the time of this audit.
- Overall CI: NOT YET COMPLETE; do not treat this commit as fully green until the remaining job completes.

## Release recommendation

**HOLD — NOT READY FOR RELEASE.**

F-01 must be closed before claiming that merchant suspension is enforced. F-02 requires a Founder decision on automatic versus manual enforcement. F-03 requires real PostgreSQL lifecycle coverage before financial correctness can be considered fully verified. PR #163 must remain OPEN and DRAFT pending these items and Founder approval.

No merge, release, deployment, external payment action, provider activation, or financial operation was performed.


## Branch follow-up — 2026-12-09 (not a release re-approval)

This addendum supersedes earlier implementation observations only where explicitly stated. The original audit snapshot and its findings remain historical evidence; this is not a fresh integrated release audit.

1. **F-01 central suspension enforcement:** implementation is now present in `runAuthorizedTenantOperation` for the configured commercial write permissions. PostgreSQL integration coverage exercises a real suspended tenant, a blocked write (HTTP 423), an audit denial record, and successful restoration after lift. The run that last verified this path passed its PostgreSQL RLS Integration job; the current PR head must still complete CI before this addendum is treated as verified for the latest code.
2. **F-02 automatic 24-hour suspension:** remains OPEN / NOT IMPLEMENTED. No scheduler, worker, outbox processor, or automatic suspension activation is included.
3. **F-03 PostgreSQL lifecycle coverage:** improved with a PostgreSQL test for owner-asserted full payment receipt, database-generated `received_at`, exact 24-hour `dueAt`, idempotent replay, conflicting receipt rejection, non-owner denial, and append-only enforcement. A further integration assertion now verifies commission assessment is rejected without the persisted receipt and advances to the commission-rate fail-closed gate after receipt. Latest CI is pending at this addendum's commit.
4. **Payment receipt semantics:** migration 041 persists the store owner's assertion of full customer payment; it is not independent bank/provider verification. Partial customer payments are not supported. The API rejects the legacy request-only `salePaymentConfirmed` flag for new commission assessments.
5. **Release decision:** HOLD. Founder approval of the architecture, an approved commission rate, complete latest-HEAD CI, operational review, and separate explicit activation authorization remain outstanding. PR #163 remains OPEN / DRAFT / NOT MERGED.


## Branch follow-up — Outbox lifecycle hardening (2026-12-09)

This is an implementation addendum only; it does not close F-02 or grant release/activation approval.

1. Migration 042's durable outbox remains dormant. Receipt and outbox insertion share the same transaction; the application role remains INSERT-only and no worker role or scheduler is provisioned.
2. Migration 043 adds update-time database guards for immutable job identity/deadline, bounded attempt count, `next_attempt_at >= due_at`, and permitted state transitions. A claim from pending to processing must increment attempts exactly once and cannot claim an exhausted job.
3. PostgreSQL integration assertions were added for attempts above the maximum, an attempt time earlier than the due time, and mutation of the immutable due time. `db:migrate:check` now includes migration 043.
4. These new assertions are awaiting the CI run for the current PR head. They are implementation evidence, not yet verified test evidence.
5. F-02 remains OPEN / NOT IMPLEMENTED: no worker, scheduler, processor, or automatic suspension is active. Release remains HOLD; PR #163 remains OPEN / DRAFT / NOT MERGED.


## Branch follow-up — Outbox claim boundary (2026-12-09)

1. Migration 044 adds a database constraint enforcing `attempt_count <= max_attempts` for all rows and an update guard rejecting pending-to-processing claims before `next_attempt_at`.
2. The migration syntax check includes 044. A PostgreSQL integration assertion attempts an early claim and expects the database to reject it.
3. The migration and assertion are committed but remain unverified until the CI run for the current HEAD completes. This does not activate a worker or grant claim privileges to the application role.
4. F-02 remains OPEN / NOT IMPLEMENTED. Automatic suspension remains inactive; release remains HOLD.

## Branch follow-up — Lease-token fencing implementation (2026-12-09)

1. Migration 045 adds a per-claim UUID lease token and validates that token, owner, and expiry are present exactly while an outbox row is processing.
2. The update guard now requires a fresh token and finite future lease for a claim; renewals preserve owner/token and extend an unexpired lease; processing exits release all lease fields.
3. A SECURITY INVOKER transition function performs tenant-context and current-token compare-and-set checks for renewal, retry, completion, cancellation, and dead-letter. It is revoked from PUBLIC and `infinyx_app`. No worker role, claim privilege, scheduler, or processor is enabled.
4. The PostgreSQL integration test now covers a valid token claim, renewal, stale-token rejection, and retry without double-incrementing the attempt count. The test has not yet been confirmed by CI for the current HEAD.
5. Expired-lease recovery and its concurrency/exhausted-attempt behavior are still NOT IMPLEMENTED. No automatic suspension is active; F-02 remains OPEN. Release remains HOLD and PR #163 remains OPEN / DRAFT / NOT MERGED.

## Branch follow-up — Atomic claim and expired-lease recovery (2026-12-09)

1. Migration 046 adds a bounded `FOR UPDATE SKIP LOCKED` claim function that checks tenant context and due timestamps, increments attempts once, and assigns a fresh database UUID lease token.
2. It adds an atomic expired-lease recovery function. Retryable jobs return to pending with bounded database-time exponential backoff; exhausted jobs move to dead_letter. Row locks and state/expiry predicates make concurrent recovery single-winner.
3. The application role remains INSERT-only. Both functions are SECURITY INVOKER and revoked from PUBLIC and `infinyx_app`; no worker role, grants, scheduler, or processor have been created or activated.
4. PostgreSQL integration assertions use seeded processing fixtures to test lease renewal, stale-token rejection, retry attempt accounting, concurrent recovery, exhausted-attempt dead-letter, and refusal to claim a not-yet-due job. A real claim of a payment-receipt job after its 24-hour deadline is not yet exercised end-to-end.
5. These new assertions await CI on the latest PR head. F-02 remains OPEN / NOT IMPLEMENTED as an operational automatic-suspension capability. Release remains HOLD; PR #163 remains OPEN / DRAFT / NOT MERGED.

## Verification addendum — PR #163 HEAD 24a52a55 (2026-12-09)

The latest CI workflow for PR #163 at HEAD `24a52a55ce9941e8fad50df9441cff1406cbd95e` completed successfully. All nine CI jobs passed: PostgreSQL RLS Integration, Dependency Security Audit, Ubuntu Node 22/24, Windows Node 22/24, macOS Node 22/24, and Keycloak OIDC/PostgreSQL BFF Interoperability. The separate RINOVYX RTL Browser E2E workflow also passed.

This closes the pending-CI verification note for the migrations and test assertions present at that exact HEAD. It does not close F-02. The current evidence covers database primitives and seeded lease/recovery fixtures; it does not demonstrate a real 24-hour-due claim using a production worker identity or an end-to-end transaction that creates the merchant suspension and its audit event.

F-02 remains OPEN / NOT IMPLEMENTED as an operational automatic-suspension capability. No worker role or grants, scheduler, processor, provider, or runtime activation exists. Release remains HOLD. PR #163 remains OPEN / DRAFT / NOT MERGED. Founder approval remains PENDING.

## Verification scope correction — positive due-job claim and privilege boundary added (2026-12-09)

A subsequent test change after the `24a52a55` CI run expands the verification scope and supersedes the earlier statement that no real due-job claim fixture existed:

1. The PostgreSQL integration test now creates a disposable confirmed order and inserts a receipt with database time 25 hours in the past. The outbox due timestamp is derived from the persisted receipt. Two independent database connections concurrently invoke the actual claim function; the assertion requires exactly one total claimed row, with one attempt consumed and a lease token persisted.
2. The same test asserts `infinyx_app` has INSERT but no SELECT/UPDATE/DELETE privilege on the outbox, and no EXECUTE privilege on the claim, recovery, or lease-transition functions.
3. These additions are committed after the successful `24a52a55` CI snapshot. They are not covered by that success result. CI must pass for the current HEAD before these new assertions can be treated as verified.

F-02 remains OPEN / NOT IMPLEMENTED as an operational automatic-suspension capability. Database claim/recovery primitives remain dormant; no worker role/grants, scheduler, processor, provider, or runtime activation exists. Release remains HOLD. PR #163 remains OPEN / DRAFT / NOT MERGED; Founder approval remains PENDING.

## Worker transaction design — draft only (2026-12-09)

Added `docs/architecture/RINOVYX-AUTOMATIC-COMMISSION-SUSPENSION-WORKER-TRANSACTION-DESIGN-001.md` revision 0.1.0. It defines the intended atomic boundary for lease validation, tenant serialization, live settlement re-evaluation, suspension insertion, security audit append, and outbox completion. It also records fail-closed outcomes, concurrency/idempotency controls, future least-privilege worker-role requirements, and required failure-injection tests.

This is a design artifact only. No worker code, role, grants, scheduler, credential, or runtime activation was created. The disputed-statement retry policy remains an explicit open decision. F-02 remains OPEN / NOT IMPLEMENTED as an operational capability. Release remains HOLD; PR #163 remains OPEN / DRAFT / NOT MERGED.

### Worker transaction design source-alignment update (2026-12-09)

Worker transaction design revised to 0.1.1 after direct comparison with the current manual suspension route and audit API:
- Exact statement eligibility predicate retained: selected statement states are open/closed/overdue/disputed and the existing SQL uses `state='disputed' OR amount_due_minor_units > disputed_amount_minor_units`.
- Any selected disputed statement or open statement fails closed; cutoff is anchored to the newest closed/overdue eligible statement.
- Audit append must receive the same transaction object as the suspension insert and outbox completion.
- A system worker must not impersonate a human user. The audit schema permits a null actor; correlation-ID convention for system-originated actions remains OPEN pending approval.

No worker implementation or activation has occurred. F-02 remains OPEN / NOT IMPLEMENTED. Release HOLD.

### Blocking system-audit transaction gap (2026-12-09)

Worker design revision 0.1.2 records a blocking compatibility issue: `PostgresSecurityAuditSink` requires a registered tenant transaction context created by the authenticated user-membership transaction helper. A null `actorUserId` avoids human-actor matching but does not remove the registered-context requirement. A background worker cannot impersonate a human or fabricate this context.

A dedicated, narrowly scoped system tenant transaction context and audit-sink acceptance policy must be designed and security-reviewed before worker implementation. It must preserve tenant RLS, force null human actor, restrict event/resource types, and share the same database transaction as suspension and outbox completion. No system identity, role, grant, worker, or activation has been created.

Status: BLOCKING / DESIGN DECISION REQUIRED. F-02 remains OPEN / NOT IMPLEMENTED. Release HOLD.

### System transaction boundary — expanded review finding (2026-12-09)

Source review of `security-audit.ts`, `postgres-security-audit-sink.ts`, `tenant-transaction.ts`, `authorized-tenant-operation.ts`, and migrations 042–046 confirms two independent gaps before a background worker can safely create an auditable suspension:

1. The audit sink accepts tenant events only with a registered transaction context created by the human membership transaction path. A null `actor_user_id` does not establish a system identity or satisfy this context requirement.
2. The current audit event type allowlist does not include a dedicated automated merchant-suspension event. The generic `privileged.action` event must not be used as an unrestricted system escape hatch.

The worker transaction design now proposes a distinct internal system transaction context, lease-tuple validation at transaction entry and final completion, a separately approved least-privilege non-owner/non-BYPASSRLS worker role, and a narrow system audit allowlist with null human actor and job-derived correlation ID. Suspension insert, audit append and outbox completion must share one transaction and one tenant RLS context.

This is a design proposal only. No role, grant, credential, code path, scheduler or worker was created. F-02 remains OPEN / NOT IMPLEMENTED. Release HOLD.

### Worker role privilege contract (2026-12-09)

The architecture draft now defines a least-privilege role contract and real-PostgreSQL verification matrix. Required properties include non-owner/non-superuser/non-`BYPASSRLS`, no membership in `infinyx_app` or privileged roles, object-by-object grants, tenant-scoped read-only access to financial source records, no ability to mutate payments/ledger/statements or lift suspensions, and no arbitrary outbox/audit writes. Exact function grants and the feasibility of a narrowly scoped audit INSERT path remain open design decisions.

The test plan requires catalog-level positive and negative privilege assertions, RLS cross-tenant denial, wrong/expired lease rejection, default-privilege inspection, and disposable CI-only roles. No database role, grant, credential or production access was created. Role/grant implementation remains NOT APPROVED; scheduler and worker activation remain prohibited.


## Integrated re-audit addendum — 2026-12-09, HEAD a5e60c316d677e87aeacb6a068a5ea9fe385db9d

- Review basis: refreshed PR #163 metadata, exact branch HEAD, migrations 045–046, worker transaction design revision 0.1.9, PostgreSQL RLS integration test source, and workflow run/job records.
- PR #163 remains OPEN / DRAFT / NOT MERGED. Its current base is `feature/security-foundation-v1-integrated` at `8e94176ef9070f5dc2eca4197abf4da37dafd1ce`.
- Current HEAD workflow snapshot: PostgreSQL RLS Integration SUCCESS; Dependency Security Audit SUCCESS; Keycloak OIDC/PostgreSQL BFF interoperability SUCCESS; Ubuntu Node 22 SUCCESS; Windows Node 22 SUCCESS; macOS Node 22 SUCCESS; Windows Node 24 SUCCESS; Ubuntu Node 24 SUCCESS; RINOVYX RTL Browser E2E SUCCESS; macOS Node 24 QUEUED. Overall CI is therefore INCOMPLETE, not fully green.
- The current PostgreSQL RLS job ran migrations and the existing real PostgreSQL RLS/session integration suite successfully. This does not prove the dormant worker lifecycle because no worker role is provisioned and claim/recovery/lease functions are not executed by that suite.
- The latest test commit adds a catalog assertion for the forced tenant policy on `rinovyx_commission_suspension_outbox`. This verifies policy structure, not runtime cross-tenant behavior for a future worker.
- Android PR #176 is a separate local-only shell track. Its exact head `17eb290de8a63bd5c11e584d3b672fe9451243c9` has a successful Debug APK workflow, including JavaScript/HTML validation and APK artifact upload. This is not device QA, release signing, backend integration, or production readiness.

### F-05 — Standalone outbox completion bypass remains in Migration 045
**Severity: BLOCKER for automatic worker approval**

Migration 045 defines `transition_rinovyx_commission_suspension_outbox_lease(...)` with an accepted `complete` action. For a current unexpired lease, that action changes the outbox row to `completed`, sets `completed_at`, and releases lease fields. It does not require a suspension decision, suspension insert, or security-audit append in the same transaction. Although PUBLIC and `infinyx_app` execution are revoked and no worker role/grant currently exists, the function contract itself exposes a bypass to any future principal that receives EXECUTE.

Required closure:
1. Remove `complete` from the standalone lease-transition function, or otherwise make completion possible only through a single atomic processing entry point.
2. The atomic entry point must re-check eligibility, write the suspension if appropriate, append the audit event, and complete the outbox row in one transaction.
3. Add PostgreSQL tests proving the lease-transition function cannot independently complete a job and that injected failures in suspension/audit/outbox writes roll back the entire transaction.
4. Re-audit function owner, SECURITY mode, RLS, role attributes, memberships, table/column privileges and function ACLs after the corrective migration.
5. Keep Migration 047, role/grant/credential provisioning, scheduler, processor, and runtime activation on HOLD until separate Founder authorization and security review.

### Updated release and approval decision

**HOLD — NOT READY FOR RELEASE OR AUTOMATIC WORKER APPROVAL.**

F-01 central suspension enforcement has a recorded implementation and PostgreSQL test path, but current-HEAD CI remains incomplete until macOS Node 24 finishes. F-02 automatic worker activation remains unimplemented and unauthorized. F-05 is an additional source-level security blocker. The current evidence does not authorize production migration, worker privileges, scheduler activation, merge, or release.


## CI completion addendum — 2026-12-09

The previously in-progress workflow runs for the documentation-integrated commit `8e3e2c2a65d5750eaafa20480b85d0e4d4cc910b` have now completed:

- CI run `48381339234`: SUCCESS, all 9 jobs successful.
- RINOVYX RTL Browser E2E run `48381338903`: SUCCESS.
- PostgreSQL RLS Integration: SUCCESS.
- Keycloak OIDC and PostgreSQL BFF Interoperability: SUCCESS.
- Dependency Security Audit: SUCCESS.
- Node 22 verification: Ubuntu, Windows and macOS SUCCESS.
- Node 24 verification: Ubuntu, Windows and macOS SUCCESS.

This closes the CI-completion item for commit `8e3e2c2` only. It does not close the standalone outbox completion bypass (F-05), does not execute the dormant worker lifecycle, and does not establish production deployment, live OIDC realm MFA enforcement, provisioned finance staff, an approved commission rate/basis, or Android device QA.

PR #163 remains OPEN / DRAFT / NOT MERGED. Release remains HOLD.


## Suspension enforcement evidence refinement — 2026-12-09

The source and test re-read confirms the central guard is used by the customer, follow-up, marketing, sales-assistant, order, and product/store route families. The guard serializes configured blocked permissions against suspension start/reactivation with the tenant advisory lock, checks for an active suspension, writes a denial audit event, and returns HTTP 423 through the API error mapping.

The real PostgreSQL RLS test `enforces the complete manual suspension, payment and reactivation path under real PostgreSQL RLS` verifies:
- manual suspension creation and idempotent repeat;
- a marketing campaign write is rejected with HTTP 423 while suspended;
- dashboard read remains available;
- commission payment submission and platform-finance verification remain available;
- reactivation succeeds after the statement is paid and the minimum period has elapsed;
- a campaign write succeeds after reactivation.

Coverage limitation: this single PostgreSQL scenario does not individually exercise every permission in `SUSPENSION_BLOCKED_PERMISSIONS`, nor does it prove every route family is blocked under suspension. The permission list and route mappings were source-inspected, but a full per-permission PostgreSQL matrix remains a recommended pre-release hardening task. The current test also uses a test-authenticated principal and provisioned test finance verifier; it is not evidence that a deployed OIDC realm enforces OTP or provisions production finance staff.

The seller's `order.payment.receipt.record` permission is intentionally distinct from order creation/update and is not in the current suspension-blocked set. Its availability during suspension should remain an explicit product-policy choice: it may represent recording payment on an existing confirmed/fulfilled order, but it can also create a new 24-hour evaluation outbox event. No policy change is made by this audit.


## 12. Current verification snapshot — 2026-12-09

This section supersedes earlier queued/running CI snapshots above for the exact PR #163 HEAD recorded here; historical entries are retained as historical evidence.

- PR: #163, Open / Draft / Not Merged.
- Branch: `feature/rinovyx-v0.1-product-completion`.
- Exact HEAD checked: `488a6d2719ad8c2da51f23ba82288e7d36a2b59b`.
- CI run: `48382227074`.
- Eight of nine CI jobs are completed successfully: Keycloak OIDC/PostgreSQL BFF Interoperability, PostgreSQL RLS Integration, Dependency Security Audit, Ubuntu Node 22, Ubuntu Node 24, Windows Node 22, Windows Node 24, and macOS Node 24.
- macOS Node 22 remains `queued` on the latest refresh. The CI run is therefore incomplete; no 9/9 green claim is made.
- Separate Browser E2E run `48382227014`: completed successfully.
- The PostgreSQL RLS Integration job is successful on this HEAD. The test source includes the real-PostgreSQL matrix for all 12 configured suspension-blocked commercial-write permissions and the permitted `commission.manage` exception. This run's success confirms the job passed; it does not close F-05.
- F-05 remains a blocker for automatic worker approval: Migration 045 still accepts standalone `complete` and can mark an outbox row completed without the atomic business decision, suspension write, and audit append.
- No corrective migration, worker role/grant/credential, processor, scheduler, or runtime activation is authorized or performed. Migration 047 remains on HOLD.
- PR #176 Android Debug Build run `48381638698` completed successfully on Android branch HEAD `b2571ee4254c597a4e2670e8866d3ab987ad7c10`. This is a Debug artifact only; it does not establish backend integration, device QA, signed release readiness, or deployment.

**Decision:** Both PRs remain Draft/Open/Unmerged. Release remains HOLD. The only pending CI item on PR #163 is macOS Node 22; F-05 and the previously listed production, policy, finance, MFA, hosting, worker, and Android readiness gates remain open.


## 13. CI completion for audit-report commit — 2026-12-09

- PR #163 remains Open / Draft / Not Merged at HEAD `3358ec24c4b5c82ef4b8fe9f766913c2c13adef7`.
- CI run `48383110234` is now completed with all nine of nine jobs successful: PostgreSQL RLS Integration, Keycloak OIDC/PostgreSQL BFF Interoperability, Dependency Security Audit, Ubuntu Node 22/24, Windows Node 22/24, and macOS Node 22/24.
- Separate Browser E2E run `48383110235` completed successfully.
- This closes the CI-completion item for this exact audit-report commit. It does not close F-05, does not exercise an enabled outbox worker, and does not establish production deployment or release readiness.
- PR #176 remains Open / Draft / Not Merged. Its Debug APK success is evidenced by run `48381638698` on prior source HEAD `b2571ee4254c597a4e2670e8866d3ab987ad7c10`. The QA report was subsequently updated on Android branch HEAD `abcd84195f3c6f53207a73ca96b794875ad53129`; no new Android build result is claimed for that documentation-only commit.

**Current decision:** CI for PR #163 is green on the exact HEAD above; Release remains HOLD. F-05 and the worker/security, finance, production OIDC/MFA, hosting, policy, and Android device/release integration gates remain open. No Migration 047, worker role/grant/credential, processor, scheduler, merge, deployment, or release was performed.


## 14. Independent worker privilege-model review — 2026-12-09

**New blocker F-06: SECURITY INVOKER / least-privilege mismatch.**

Migrations 045 and 046 define the lease-transition, claim and recovery routines as SECURITY INVOKER. These routines perform SELECT/UPDATE operations on the outbox table. The worker design, however, requires a worker identity with EXECUTE-only access and no direct outbox UPDATE/DELETE. Under SECURITY INVOKER, EXECUTE alone does not confer the underlying table privileges; granting the worker the necessary broad table privileges would undermine the stated direct-mutation boundary. The current app role has no table SELECT/UPDATE/DELETE and cannot execute the routines; no worker identity exists. This is a future-provisioning blocker, not evidence of present reachability.

**Required closure:** select and verify one model before worker provisioning: (A) narrowly scoped SECURITY DEFINER routines owned by a dedicated NOLOGIN/NOSUPERUSER/NOBYPASSRLS owner demonstrably subject to forced RLS, with fixed search_path and cross-tenant behavioral tests; or (B) SECURITY INVOKER with explicitly documented minimum table privileges and comprehensive proof that direct SQL cannot bypass lifecycle controls. Do not provision either model until separate Founder authorization. Add real-PostgreSQL tests under the actual worker login and effective routine identity, including mismatched tenant context, direct table access, ACLs, role membership, and rollback.

**Current state:** F-05 and F-06 remain open. No migration, function security mode, owner, role, grant, credential, scheduler, processor or runtime activation was changed. PR #163 remains Draft/Open/Unmerged; Release remains HOLD.


## 15. Automatic suspension worker — policy-clock finding F-07 and proposed boundary

F-07 — BLOCKER: receipt-based Outbox due time is not the authoritative suspension eligibility timestamp. Migration 042 fixes due_at at payment receipt received_at + 24 hours. The manual suspension router instead locks and evaluates settlement statements, rejects disputed/open statements, selects the latest overdue statement, computes getRinovyxSettlementCutoff(settlement_date), and applies the minimum suspension period from that cutoff. These time references can differ. Therefore due_at may trigger an evaluation but must never, by itself, authorize suspension.

The worker's no-eligibility behavior is not settled by current source evidence. Founder/product policy must choose whether a due job with no currently eligible overdue statement is final no-op, is retried until the settlement cutoff, or follows a separately specified rule. No such policy was selected or implemented in this audit.

Recommended privilege boundary (design proposal only): dedicated NOLOGIN/NOSUPERUSER/NOBYPASSRLS routine owner; separate non-owner worker login with EXECUTE only on narrowly scoped SECURITY DEFINER claim/process/recovery entry points; fixed safe search_path; explicit tenant predicates; FORCE RLS verification; no direct worker table DML. Existing INVOKER lifecycle helpers can only be called within the controlled definer boundary if the routine owner has the narrowly scoped privileges. This proposal requires independent PostgreSQL tests and Founder approval before any migration or grant.

Atomicity requirement: the process-one-job entry point must verify the current lease, acquire the same tenant advisory lock as the manual suspension route, re-evaluate authoritative statement/payment/dispute state, insert at most one active suspension if eligible, append the system audit event, and complete the outbox row in one transaction. Any failure must roll back all business writes. Standalone p_action='complete' remains prohibited.

Status: F-05, F-06 and F-07 remain open. No code, migration, role, grant, credential, scheduler, processor or runtime activation was changed. PR #163 remains Draft/Open/Unmerged; Release remains HOLD.


## 16. Founder decision recorded — F-07 retry-until-authoritative-eligibility policy (2026-12-09)

Founder explicitly approved the proposed policy: when the receipt-based Outbox deadline (receipt time + 24 hours) is due but no authoritative overdue settlement statement is eligible, the job must remain retryable and be scheduled for re-evaluation at the next authoritative settlement eligibility point. It must not be marked completed as a final no-op, and it must not trigger an early suspension.

At retry, a future processor must re-evaluate current settlement statements, dispute state, verified payments, posted adjustments, and active suspension under the same tenant advisory lock as the manual suspension path. The receipt-based due_at is an evaluation trigger only. It cannot replace the settlement cutoff or the existing minimum-suspension-duration rule. Retry scheduling must be database-derived, bounded, and lease-fenced; the original receipt timestamp and due_at remain immutable. No-eligibility is a retryable outcome; only a valid authoritative decision may be committed as a final completion outcome. Exhausted retries must use the bounded dead-letter/approved-alert path, never silent drop.

**Scope boundary:** this is approval of the product policy only. It does not authorize Migration 047, database role/owner/grant/credential changes, SECURITY mode changes, worker/processor implementation or activation, scheduler activation, provider connection, merge, deployment, or release. F-05 and F-06 remain open blockers; PR #163 remains Draft/Open/Unmerged and Release remains HOLD.

## 17. F-05 independent source re-check and closure test contract — 2026-12-09

**Finding reconfirmed in current branch source:** Migration 045 accepts `complete` as a standalone lease-transition action. The routine writes `state = completed`, `completed_at = clock_timestamp()`, and clears the lease fields when supplied a valid unexpired lease. The update guard validates lease fencing and legal state transition shape but does not require a suspension decision or security-audit append. This is a source-level blocker for any future worker EXECUTE grant; current PUBLIC/app revokes and the absence of a worker identity limit present reachability only.

**Required closure before worker authorization:**
- Reject standalone `complete` at the transition-function boundary, without mutating the row; retain all existing renewal/retry/cancel/dead-letter and lease-fencing guarantees.
- Allow `completed` only inside a dedicated atomic process-one-job transaction that verifies the current lease, acquires the manual-suspension tenant advisory lock, re-evaluates authoritative financial eligibility, and atomically writes the eligible suspension (if any), the corresponding security-audit event, and the outbox completion.
- Under the Founder-approved F-07 policy, absence of an eligible overdue settlement statement is retryable: no suspension, no completion, bounded database-derived retry, immutable original receipt/due timestamp.
- Add real-PostgreSQL tests for valid-lease standalone completion rejection/no state change; wrong tenant/worker/token; expiry; eligible processing; F-07 no-eligibility retry; disputed/open and verified-paid cases; duplicate/stale invocations; manual/automatic concurrency; and failure injection after suspension, after audit, and immediately before completion. Every injected failure must leave no partial suspension, audit, or completed state.
- Re-audit function owner, SECURITY mode, safe search_path, ACLs, role attributes/memberships, FORCE RLS and effective privileges. Do not solve F-06 by granting direct worker table DML.

**Current disposition:** F-05 remains OPEN / BLOCKER. This is an evidence-backed corrective specification only; no migration or code change is made. Migration 047, role/owner/grant/credential provisioning, worker/processor and scheduler activation remain unauthorized. F-06 remains open. PR #163 remains Draft/Open/Unmerged; Release remains HOLD.

## 18. F-06 independent source re-check — 2026-12-09

Migration 046 was inspected directly at the current PR branch. The claim and expired-lease recovery functions are both `SECURITY INVOKER`; each performs direct SELECT/UPDATE against the outbox table. Migration 045's lease-transition helper is likewise SECURITY INVOKER and directly updates the outbox. EXECUTE is revoked from PUBLIC and `infinyx_app`. The existing PostgreSQL catalog test confirms those revocations and INVOKER mode, but does not provision a worker login or test a worker's effective privileges.

This confirms F-06: a future worker granted EXECUTE only cannot use the current INVOKER routines without underlying table privileges. Granting direct outbox SELECT/UPDATE to make them work would violate the intended EXECUTE-only boundary. Current state remains dormant; no worker identity or grant exists, so this is a future-provisioning blocker rather than a demonstrated present exploit.

**Required closure:** adopt and test a least-privilege boundary before provisioning. Preferred proposal: dedicated NOLOGIN/NOSUPERUSER/NOBYPASSRLS routine owner subject to FORCE RLS; narrowly scoped SECURITY DEFINER claim/recover/process entry points with fixed safe search_path, schema-qualified references and explicit tenant predicates; separate worker LOGIN with EXECUTE only and no owner membership or direct tenant-table/outbox DML. Real-PostgreSQL tests must inspect owner attributes, memberships, function security mode, ACLs, default ACLs, effective privileges, direct table denial, mismatched tenant context, cross-tenant token/job denial, and successful bounded lifecycle behavior through the approved entry points.

No migration, role, grant, credential, function security mode, scheduler, processor or runtime activation was changed. F-06 remains OPEN / BLOCKER; Migration 047 remains HOLD.

## 19. Additional F-07 retry-budget compatibility finding — 2026-12-09

Independent source review found that the current bounded retry implementation may conflict with the Founder-approved F-07 policy. Migration 042 defaults `max_attempts` to 12. Migration 046 increments `attempt_count` on each successful pending-to-processing claim, refuses further claims at the ceiling, and dead-letters an expired processing lease when attempts are exhausted. F-07, however, requires a job with no authoritative eligible overdue statement to remain retryable until the next authoritative settlement eligibility point. That interval is not guaranteed to fit within 12 claims.

If each normal time-based eligibility recheck consumes an attempt, the job can be dead-lettered before the authoritative cutoff, contrary to the approved policy. The design must distinguish normal policy deferral from failed execution: persist a database-derived next evaluation time, avoid consuming the worker-failure budget for a successful deferral, and still retain bounded handling for actual execution failures. The current schema/state machine does not yet define that distinction.

Required verification includes more than 12 policy deferrals without premature dead-letter, genuine repeated worker failures reaching the configured failure ceiling, no early polling, lease-fenced rescheduling, immutable receipt/due timestamps, and evaluation when authoritative eligibility is reached.

**Disposition:** F-07 policy approval remains valid; the retry-budget contract is an additional open design blocker. No implementation, migration, role/grant change, worker, scheduler, or activation was performed. PR #163 remains Draft/Open/Unmerged and Release remains HOLD.


## 20. Outbox retry-state redesign — audit finding (2026-12-09)

The current retry state machine is incompatible with the approved F-07 policy unless normal policy deferrals are separated from execution failures. Migration 046 increments `attempt_count` when a pending job is claimed, and the claim path refuses further work at `max_attempts`. Expired-lease recovery moves exhausted jobs to `dead_letter`. Because the authoritative settlement cutoff can be later than 12 evaluation cycles, a correctly functioning worker could exhaust its budget while merely waiting for eligibility.

**Finding:** the current attempt counter conflates claim volume with execution failure. This is a design blocker for F-07 implementation, not a present exploit; the worker is not provisioned or active.

**Required redesign:**
1. Claims and lease renewals must not consume the execution-failure budget.
2. A successful policy deferral must atomically release the current lease, persist a database-derived next evaluation time, and return the job to pending without incrementing execution failures.
3. Actual transient worker failures must increment a separate bounded failure counter exactly once and use database-derived backoff.
4. Expired leases must be treated as execution failures unless a policy deferral was already durably committed.
5. Only the atomic process-one-job transaction may complete a job; generic lease transition must reject `complete`.
6. Keep receipt identity and original `due_at` immutable; enforce tenant, worker and lease-token fencing on every transition.
7. Add operator-visible handling for disputed/open statements and exhausted execution failures; do not silently drop work.

**Required PostgreSQL evidence:** more than 12 policy deferrals without dead-letter; repeated genuine failures reaching the configured failure ceiling; claims/renewals not increasing failure count; no early claim before next_attempt_at; stale lease rejection; immutable receipt/due time; idempotent lease recovery; and successful evaluation when the authoritative cutoff is reached.

The manual route's current rule remains authoritative: relevant disputed or open statements block automatic suspension. Whether these cases should be automatically rechecked, sent to manual review, or terminally cancelled remains a Founder/product policy question; this audit does not select an outcome.

**Disposition:** design specification only. No migration or runtime code changed. F-05/F-06 remain open; the F-07 retry-budget compatibility gap is now specified but not implemented. PR #163 remains Draft/Open/Unmerged; Release remains HOLD.


## 21. Application-clock versus database-clock mismatch (2026-12-09)

**Finding:** the manual suspension router uses application-process `new Date()` for cutoff and reactivation decisions and for `suspended_at`, while receipt/outbox due times and lease expiry use database-generated timestamps / `clock_timestamp()`. The suspension table columns `suspended_at` and `minimum_until` are required values without database defaults. The route also captures the decision time before waiting for the tenant advisory lock.

**Impact:** application clock skew can make manual suspension or reactivation early or late relative to database-generated financial events. A stale pre-lock timestamp can cause a safe but unnecessary deferral. The current source does not demonstrate production exploitation; this is a correctness and consistency blocker for automatic processing because manual and worker paths must share one authoritative clock.

**Required closure:** use a transaction-scoped database instant sampled after the tenant advisory lock for cutoff eligibility, reactivation eligibility, and persisted `suspended_at`; derive all worker scheduling and policy evaluation from the same authoritative clock contract. Keep Asia/Tehran date-boundary logic deterministic and validate it against deployed timezone data. Add tests for positive/negative app clock skew, pre-lock delay, exact cutoff boundaries, and manual/worker parity.

**Disposition:** read-only source finding; no code or migration change. This is an additional blocker alongside F-05, F-06 and F-07. Release remains HOLD.
