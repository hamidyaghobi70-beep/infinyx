# RINOVYX PR #156 Identity Session Revocation Test Coverage Addendum R0.1

- **ID:** RINOVYX-PR156-IDENTITY-SESSION-REVOCATION-ADDENDUM-001
- **Revision:** R0.1
- **Date:** 2026-12-07
- **Status:** DRAFT — INDEPENDENT SOURCE/TEST REVIEW; PASS WITH TEST/OPERATIONAL GAPS; NOT FOUNDER-APPROVED
- **PR:** #156 — Open / Draft / Unmerged
- **Reviewed head:** `da85ba7ae02310d40dbdab4ed6642e7f222a5961`
- **Base:** `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`

## 1. Executive assessment

PR #156's Migration 038 and session-store changes materially address the stale-session reactivation and session-creation/lifecycle race identified in the PR #143 baseline.

The implementation adds:
- a per-user monotonic `session_security_generation`;
- a per-session captured `identity_lifecycle_version` and `user_session_security_generation`;
- a transaction in session creation that locks the active lifecycle row and then the user security row;
- a lifecycle-transition trigger that takes the same lifecycle-to-user lock order, increments the generation and revokes local sessions in the same transaction;
- generation and lifecycle-version checks on session lookup, touch and refresh paths;
- a forward-only migration that revokes pre-existing sessions and binds them to a nonmatching generation.

The new PostgreSQL integration suite provides meaningful real-database coverage for suspend/reactivate stale-session rejection, a login attempt blocked behind an uncommitted suspension, and an in-flight provider refresh during suspension.

**Assessment: PASS WITH TEST / OPERATIONAL GAPS for the narrow Migration 038 remediation scope. This does not approve PR #156, PR #143, a merge, migration execution or deployment.**

## 2. What the source change closes

### 2.1 Permanent stale-session invalidation

Migration 038 binds each session to both the external identity lifecycle version and the user's current session-security generation. Lifecycle status transitions advance the user's generation and revoke local sessions. Reactivation advances the generation again; it does not restore the prior session generation.

The session store validates both current identity lifecycle version and current user generation in `findActive`, `touch`, refresh selection/reservation and refresh persistence. A stale session therefore remains invalid even if a privileged repair were to clear `revoked_at`, because the captured generation/version no longer matches.

### 2.2 Session creation / lifecycle lock order

Session creation begins a transaction and calls `lock_active_external_identity_lifecycle`. That function locks the active lifecycle row `FOR SHARE`, then calls the internal helper that locks the user row `FOR UPDATE`.

The lifecycle BEFORE UPDATE trigger uses the same lifecycle-row-to-user-row order before incrementing the generation. This serializes the inspected login/session-create path against lifecycle status changes. The SQL insert additionally rechecks lifecycle version and generation before writing the session.

### 2.3 Refresh invalidation

The final refresh persistence query checks the captured lifecycle version and user generation. The lifecycle transition trigger revokes sessions and clears an in-flight `refresh_attempt_id` in the same transaction. The integration test verifies that an in-flight provider refresh does not persist the rotated token after suspension.

### 2.4 Existing sessions

Migration 038 preflights existing sessions, revokes them, clears refresh reservations, binds lifecycle versions and assigns generation zero. New live users start at generation one or higher, so pre-migration sessions cannot pass the generation check. This deliberately forces reauthentication after the migration.

## 3. Integration evidence found

`test/security/external-identity-session-revocation.integration.test.ts` contains three real-PostgreSQL tests:
1. Suspend/re-activate: verifies sessions are revoked, remain rejected after reactivation, lifecycle-version mismatch prevents a manually cleared `revoked_at` from restoring a stale session, new sessions work, and terminal `revoked` cannot return to active.
2. Concurrent login: holds an uncommitted suspension on one connection, starts session creation through the application pool, observes it waiting on the lifecycle lock, commits suspension, and verifies creation fails with no session row.
3. In-flight refresh: pauses the provider refresh, suspends the identity, verifies the session was revoked and refresh reservation cleared, resumes provider response, and verifies no token is persisted.

The CI workflow applies migrations, creates a non-superuser / NOBYPASSRLS test role, grants the intended session operations and the two public helper functions, sets `INFINYX_TEST_DATABASE_URL`, and runs `npm run test:postgres`. The command includes the new identity-session integration test. Thus the suite is not merely a mocked unit suite in the configured PostgreSQL CI job.

## 4. Remaining test gaps

1. **Reverse lock ordering:** the concurrent-login test proves suspension owns the lifecycle row first and login waits. It does not explicitly prove the opposite ordering where login obtains lifecycle/user locks first and suspension waits, then revokes the newly committed session before subsequent authentication.
2. **Lookup/touch race:** no deterministic two-connection race test was found for `findActive` or `touch` versus lifecycle transition. The generation/status predicates are present, but the requested race matrix should test these paths directly.
3. **Refresh reservation race:** the in-flight refresh test covers suspension after reservation and before final persistence. It does not explicitly race suspension against the initial refresh reservation statement or assert both possible lock orderings.
4. **Multiple lifecycle transitions / concurrent identities:** tests cover two identities on one user and sequential lifecycle changes, but not concurrent transitions for two identities belonging to the same user. Since generation is per-user, this should be tested for lock ordering and deadlock absence.
5. **Test synchronization robustness:** the login race test polls `pg_stat_activity` for up to roughly two seconds and matches query text. This is better than timing-only sleeps, but a deterministic test barrier or explicit test-only signal would reduce environment-sensitive flakiness.
6. **Cleanup:** integration fixtures should be checked for complete cleanup of users and external identities as well as web sessions, or use a disposable schema/database per test run.

## 5. Runtime privilege gap in CI

Migration 038 conditionally grants the public helper functions to role `infinyx_app` only if that role exists when the migration is applied.

The inspected CI workflow applies all migrations before provisioning its test role. The workflow provisions `infinyx_session_test` afterward and explicitly grants it EXECUTE on:
- `user_session_security_generation_matches(uuid, integer)`;
- `lock_active_external_identity_lifecycle(uuid, text, text)`.

It also asserts that the internal `lock_user_session_security(uuid, uuid)` helper is not executable by the test role. This is useful least-privilege coverage, but it does **not** validate the conditional `infinyx_app` grant because CI does not create `infinyx_app` before Migration 038 runs. The effective production Runtime role and migration-time grant remain unproven.

Required closure: create the intended `infinyx_app` role before applying migrations in a dedicated privilege integration job (or verify the exact production role in staging), then assert both required EXECUTE grants and the absence of internal helper grants using catalog-backed `has_function_privilege` checks.

## 6. Additional operational checks

- Confirm all production migration environments create `infinyx_app` before Migration 038 or explicitly reconcile grants after migration.
- Confirm the migration runs under the intended owner and all SECURITY DEFINER functions have the expected owner, pinned `search_path`, PUBLIC revoke and effective ACL.
- Confirm the migration's preflight and forced reauthentication behavior are communicated: every existing session is revoked once Migration 038 applies.
- Confirm no other session creation, auth, refresh, websocket or future token path bypasses the generation/version checks.
- Run the complete PostgreSQL suite on the exact PR head after any subsequent edits; prior CI success is tied to the exact tested SHA.
- Keep Migration 038 forward-only; do not attempt rollback as a routine recovery mechanism.

## 7. Closure matrix against the R0.1 acceptance protocol

| Acceptance area | PR #156 evidence | Assessment |
|---|---|---|
| Suspend/reactivate does not revive old session | Real PostgreSQL test + generation/version checks | Covered |
| Session creation versus suspension | One lock-order interleaving tested | Partially covered |
| Lookup/touch versus suspension | Predicates exist; no deterministic race test | Gap |
| Suspension during provider refresh | Real PostgreSQL integration test | Covered for tested interleaving |
| Concurrent lifecycle changes across identities | Not tested | Gap |
| Outbox completion/poison-message recovery | Migration 038 uses direct transactional revocation; separate account Outbox still exists | Not in scope of this fix; account Outbox consumer gap remains |
| Runtime grants for actual `infinyx_app` | Test role receives explicit grants after migrations | Gap |
| Missing/stale generation metadata | Schema NOT NULL/check constraints and generation predicates; no separate negative integration matrix found | Partially covered |

## 8. Decision

**PASS WITH TEST / OPERATIONAL GAPS — narrow source remediation is materially sound; do not treat as final integrated approval.**

PR #156 remains Open / Draft / Unmerged. This addendum does not authorize merge. Before merge readiness, close the reverse lock-order and lookup/touch race tests, verify the actual Runtime-role grants, and re-run CI on the final exact head.

No source code was changed. No live database was queried. No role or grant was provisioned outside the CI workflow. No migration was executed against staging or production. No PR was approved, merged or deployed.

## 9. Evidence reviewed

- PR #156 head `da85ba7ae02310d40dbdab4ed6642e7f222a5961`.
- `migrations/038_external_identity_session_revocation_boundary.cjs`.
- `src/web/session-store.ts`.
- `test/security/external-identity-session-revocation.integration.test.ts`.
- `.github/workflows/ci.yml` — PostgreSQL integration role provisioning and test invocation.
- `package.json` — `test:postgres` includes the new integration suite.
- Prior acceptance specification: `RINOVYX-IDENTITY-SESSION-RACE-ACCEPTANCE-TEST-PROTOCOL-001-R0.1.md`.
