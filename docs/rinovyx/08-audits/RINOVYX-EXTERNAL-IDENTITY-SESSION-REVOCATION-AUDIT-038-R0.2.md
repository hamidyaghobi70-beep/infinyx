# RINOVYX External Identity Session Revocation — Independent Technical Audit R0.2

- **ID:** RINOVYX-SEC-AUDIT-038-001
- **Revision:** R0.2 (supersedes R0.1 for current-head findings; R0.1 retained as historical evidence)
- **Date:** 2026-12-06
- **Audit status:** PASS WITH OPERATIONAL PRECONDITIONS
- **Review type:** Independent read-only technical audit of exact PR head and CI evidence
- **Reviewed branch:** `fix/external-identity-session-revocation-038`
- **Reviewed commit:** `da85ba7ae02310d40dbdab4ed6642e7f222a5961`
- **Review base:** `security/revocation-038-review-base`
- **Base commit:** `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`
- **PR:** [#156](https://github.com/hamidyaghobi70-beep/infinyx/pull/156) — Open / Draft / Unmerged
- **Push CI:** [47701864995](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47701864995) — 9/9 jobs passed
- **Pull-request CI:** [47701869283](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47701869283) — 9/9 jobs passed

## 1. Executive result

The exact reviewed head implements the external-identity session-revocation boundary and the additional least-privilege hardening identified during the prior review. The Runtime role no longer receives direct execution permission on the internal SECURITY DEFINER user-lock helper. The controlled lifecycle-lock function performs the lifecycle-row then user-row lock sequence internally and returns the generation needed by session creation.

The exact head passed both Push and Pull Request CI: 9/9 jobs in each run, including PostgreSQL RLS/session integration, Keycloak OIDC + PostgreSQL BFF interoperability, Node 22/24 verification, dependency security audit, build/type checks, and process lifecycle tests.

A test-isolation defect discovered during this review was corrected: a commission assessment test had reused a tenant whose settlement had been closed by an earlier test. The fixture now uses a separate tenant and owner membership. The resulting exact head passed both full CI workflows.

**No blocking defect was identified within the reviewed remediation scope.** This remains a scoped technical audit, not a certification of the entire repository or staging environment.

## 2. Exact scope and reviewed files

The PR diff contains nine files:
1. `.github/workflows/ci.yml`
2. `docs/operations/RINOVYX-STAGING-RUNTIME-001.md`
3. `migrations/038_external_identity_session_revocation_boundary.cjs`
4. `package.json`
5. `src/web/session-store.ts`
6. `test/security/external-identity-session-revocation.integration.test.ts`
7. `test/security/postgres-foundation-migrations.test.ts`
8. `test/security/session-store.test.ts`
9. `test/security/postgres-rls.integration.test.ts`

The PR is isolated from PR #143 and targets only the dedicated review base at the stated base commit. It remains Draft/Open/Unmerged. No formal GitHub review has been submitted; this report records the independent technical audit evidence, not a GitHub approval review.

## 3. Technical findings

### 3.1 User-wide session generation and lifecycle invalidation — PASS

Migration 038 adds a monotonically increasing session-security generation to each user and stores both the external identity lifecycle version and user generation on every web session. Existing sessions are revoked during migration and assigned generation zero, which cannot match the live user generation.

Every external identity lifecycle status transition increments the user's generation and revokes that user's local sessions in the same database transaction. Reactivation cannot restore old sessions. A privileged repair that clears `revoked_at` alone does not restore a session whose lifecycle version or user generation is stale.

### 3.2 Lock ordering and concurrent login — PASS

Session creation calls `public.lock_active_external_identity_lifecycle(uuid, text, text)`. That SECURITY DEFINER function:
1. Locks the matching active lifecycle row with `FOR SHARE`.
2. Calls the internal user-lock helper.
3. Returns the identity ID, lifecycle version, and locked user generation.

The lifecycle-transition trigger uses the same lifecycle-row then user-row order before incrementing the generation. The application role does not call the internal helper directly. The PostgreSQL integration suite verifies that login blocks behind an uncommitted lifecycle suspension and fails after the suspension commits.

### 3.3 SECURITY DEFINER and Runtime privilege boundary — PASS

The internal helper `public.lock_user_session_security(uuid, uuid)` has PUBLIC execution revoked and is not granted to `infinyx_app` or the restricted CI Runtime test role. It is invoked only inside the controlled SECURITY DEFINER lifecycle-lock function and the migration-owned lifecycle trigger path.

The Runtime role receives execution permission only for the application-facing functions:
- `public.lock_active_external_identity_lifecycle(uuid, text, text)`
- `public.user_session_security_generation_matches(uuid, integer)`

The PostgreSQL integration suite explicitly checks that the Runtime role cannot directly execute `lock_user_session_security`, while the supported session lifecycle path continues to work.

The functions use a fixed `search_path`. The migration conditionally grants the two Runtime functions if `infinyx_app` exists when Migration 038 is applied. If the role is created later, an operator must apply the two explicit grants before enabling authenticated traffic. The complete runtime table/sequence privilege set and actual staging role attributes still require operational verification.

### 3.4 Session read, token refresh, and account barriers — PASS

Session lookup, touch, CSRF validation, and token refresh persistence enforce the relevant session revocation, lifecycle-version, and user-generation checks alongside existing account and identity lifecycle barriers. An in-flight provider refresh cannot persist a rotated token bundle after lifecycle revocation. Integration tests cover this race and confirm the refresh reservation is cleared.

### 3.5 Migration behavior and rollback — PASS WITH OPERATIONAL CONDITION

Migration 038 is forward-only. Its down migration raises an exception because reversing the boundary could invalidate session-revocation guarantees. Applying Migration 038 revokes all pre-existing web sessions, requiring users to authenticate again.

No persistent staging or production database migration was run during this work. Before any real migration, the operator must verify the target database identity, staging isolation, backup and restore evidence, migration/runtime role separation, and the two Runtime function grants. A separate explicit Founder authorization is required before execution.

### 3.6 Test isolation correction — PASS

The PostgreSQL RLS suite exposed a test-order dependency: a commission-assessment fixture reused Tenant A after an earlier settlement test had closed its settlement period. The endpoint correctly returned `settlement_already_closed`; the test's expectation of a new assessment was invalid for that reused tenant.

The fixture was isolated on Tenant C with an owner membership for the test principal. The test now runs independently of the prior tenant settlement state. This is a test-fixture correction and does not change commission business rules or financial behavior.

### 3.7 CI evidence — PASS

For exact commit `da85ba7ae02310d40dbdab4ed6642e7f222a5961`:
- Push CI: 9/9 jobs passed.
- Pull Request CI: 9/9 jobs passed.
- PostgreSQL RLS and session integration passed.
- Keycloak OIDC and PostgreSQL BFF interoperability passed.
- Ubuntu, macOS, and Windows verification across Node 22/24 passed.
- Dependency security audit passed.
- Type checking, build, migration-source validation, security-focused tests, runtime smoke tests, and process lifecycle tests passed.

CI evidence applies to the exact reviewed commit and tested CI configuration. It does not prove the state of any persistent staging resource or replace a real staging migration rehearsal and restore test.

## 4. Operational preconditions before Staging

The following remain mandatory:
1. Obtain separate Founder authorization before applying Migration 038 to any persistent database.
2. Verify the dedicated staging database identity and a recoverable, successfully rehearsed backup/restore path.
3. Verify that migration and application roles are separate.
4. Verify the actual Runtime role is not a superuser, table owner, or RLS-bypass role.
5. Ensure Runtime has EXECUTE only on the two application-facing functions listed in §3.3; do not grant direct execution of the internal user-lock helper.
6. If `infinyx_app` is created after Migration 038, apply the two required function grants before authenticated traffic is enabled.
7. Communicate that migration invalidates all existing sessions and requires re-authentication.
8. Complete broader staging gates: OIDC configuration, TLS identity, secrets and key rotation, persistent volume, one replica, monitoring, backup/restore, incident response, and synthetic-data-only acceptance.

## 5. Governance boundary

- This report audits only the Migration 038 remediation and the nine-file PR diff.
- It is not an audit or approval of all files in PR #143.
- PR #156 remains Open / Draft / Unmerged and is not targeted at PR #143 or `main`.
- No merge, release, deployment, infrastructure provisioning, persistent database migration, Provider/Agent activation, customer data, or real financial operation is authorized by this report.
- PR #143 remains Open / Draft / Unmerged and requires its own independent integrated audit and separate Founder decision.

## 6. Final decision

**Technical audit outcome: PASS WITH OPERATIONAL PRECONDITIONS.**

The exact PR #156 head has passed the two complete CI workflows and the scoped independent technical review. It is suitable to remain available for a separate Founder integration decision. This audit does not merge the PR or authorize any operational action. Staging activation remains blocked on the operational preconditions above and separate Founder authorizations.
