# RINOVYX PR #156 Remaining Closure Gates R0.1

- **ID:** RINOVYX-PR156-CLOSURE-GATES-001
- **Revision:** R0.1
- **Date:** 2026-12-07
- **Status:** DRAFT — READ-ONLY FOLLOW-UP; NOT FOUNDER-APPROVED
- **PR:** #156 — Open / Draft / Unmerged
- **Exact head:** `da85ba7ae02310d40dbdab4ed6642e7f222a5961`
- **Base:** `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`

## 1. Updated assessment

The Migration 038 remediation is structurally coherent in the reviewed source and its configured PostgreSQL CI job is green on the exact head. The previous test-coverage addendum classified the runtime-role grant as a gap. This follow-up narrows that finding:

- The staging runbook explicitly documents both required runtime EXECUTE grants.
- It explicitly says Migration 038 grants them conditionally if `infinyx_app` exists at migration time.
- It explicitly requires the operator to apply the grants before authenticated traffic if the role is created after migration.
- The repository does not contain evidence that the intended `infinyx_app` role has actually been provisioned or that the grants have been applied and verified in a real staging database.

Therefore the remaining issue is **operational verification**, not absence of a documented recovery procedure.

## 2. Confirmed controls

1. `session_security_generation` is monotonic by trigger behavior for identity lifecycle status changes and constrained to positive values.
2. Each session stores the identity lifecycle version and the user's session security generation.
3. Session creation uses a transaction and the lifecycle-row then user-row lock order.
4. The lifecycle transition trigger uses the same lock order, advances the generation and revokes all local sessions in the same transaction.
5. Session lookup, touch and refresh paths validate generation and lifecycle version.
6. Migration 038 revokes all pre-existing sessions, assigns them generation zero, and is forward-only.
7. The PostgreSQL CI job provisions a non-superuser, NOBYPASSRLS role, grants only the required session operations and public helper functions, and verifies that the internal user-lock helper is not executable by that role.
8. The PR #156 CI workflow run for the exact head was completed successfully at the time of this follow-up.

## 3. Remaining closure gates, ranked

### G1 — Test the opposite session-create lock ordering

Current integration test: suspension owns the lifecycle row first; login blocks; suspension commits; login fails.

Required additional test:
- Actor A starts session creation and successfully obtains the lifecycle SHARE lock and user UPDATE lock.
- Actor A pauses before COMMIT.
- Actor B attempts suspension and is observed waiting for the lifecycle lock.
- Actor A commits the session.
- Actor B completes suspension.
- Assert the newly created session is revoked, its generation is stale, and all subsequent lookups fail.

This is the other valid serialization order and should be explicit regression evidence.

### G2 — Runtime-role grant verification

The runbook's manual fallback is clear. Before staging authentication is enabled:
- Create the intended `infinyx_app` role before applying Migration 038, or apply the two documented grants afterward.
- Verify with catalog-backed `has_function_privilege` checks that `infinyx_app` can execute exactly:
  - `public.lock_active_external_identity_lifecycle(uuid, text, text)`;
  - `public.user_session_security_generation_matches(uuid, integer)`.
- Verify that `public.lock_user_session_security(uuid, uuid)` and trigger-only functions remain unavailable to the application role.
- Verify the actual role is not owner, superuser or BYPASSRLS and has only required table privileges.

CI's `infinyx_session_test` role is useful least-privilege evidence, but it is not a substitute for verifying the intended `infinyx_app` role.

### G3 — Post-commit lookup/touch behavior

Add real-PostgreSQL tests that:
- run lookup/touch before a lifecycle transition and establish the expected linearization boundary;
- commit the lifecycle transition;
- run a new lookup/touch after commit and assert rejection;
- verify a touch that was already in flight cannot leave the session usable after the transition commits.

A request already authorized before the transition commit may be in flight; the security contract should define this boundary. The mandatory invariant is that no new authentication/session operation beginning after the transition commit accepts the old generation.

### G4 — Refresh reservation and multi-identity contention

Add deterministic two-connection tests for:
- lifecycle transition racing the initial refresh reservation;
- two different external identity lifecycle transitions for the same user, ensuring generation increments serialize and no deadlock occurs;
- both possible lock acquisition orders for lifecycle transition and session creation.

### G5 — Test fixture hygiene

The new integration suite creates random users and external identities but its visible cleanup currently deletes web-session rows only. Ensure fixture cleanup also removes dependent identities and users, or isolate each test in a disposable database/schema. This is primarily repeatability and CI hygiene, not a demonstrated production security defect.

## 4. Clarification on the Outbox findings

Migration 038 uses direct transactional generation advancement and session revocation for external identity lifecycle transitions. That path does not require a separate identity Outbox consumer to achieve the tested lifecycle invalidation behavior.

This does not close the separate account-security Outbox consumer/retry question from the earlier audit. The account-security Outbox remains a distinct workflow and must not be treated as implemented merely because Migration 038 closes the identity lifecycle stale-session path.

## 5. CI and PR status

At the time of this follow-up:
- PR #156 remained Open / Draft / Unmerged.
- Exact head remained `da85ba7ae02310d40dbdab4ed6642e7f222a5961`.
- The pull-request CI run associated with that exact head completed with conclusion `success`.
- No merge approval or merge was issued.

## 6. Decision

**PASS WITH REMAINING TEST AND OPERATIONAL GATES — not merge approval.**

The main stale-session reactivation defect is addressed by the reviewed generation/version boundary and lifecycle/session lock protocol. The remaining gaps are targeted: reverse-order concurrency proof, lookup/touch boundary tests, refresh reservation contention, and verification of the actual Runtime database role.

PR #156 must remain Draft/Open/Unmerged until the required evidence is available and the exact final head is independently re-audited. No source code, database, role, grant, deployment or runtime configuration was changed during this review.

## 7. Evidence reviewed

- `migrations/038_external_identity_session_revocation_boundary.cjs`.
- `src/web/session-store.ts`.
- `test/security/external-identity-session-revocation.integration.test.ts`.
- `.github/workflows/ci.yml`.
- `docs/operations/RINOVYX-STAGING-RUNTIME-001.md`, particularly the Migration 038 runtime grant precondition.
- PR #156 exact head `da85ba7ae02310d40dbdab4ed6642e7f222a5961`.
