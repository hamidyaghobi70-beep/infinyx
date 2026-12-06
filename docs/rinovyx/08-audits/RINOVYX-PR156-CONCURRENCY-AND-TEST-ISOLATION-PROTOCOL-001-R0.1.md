# RINOVYX PR #156 Concurrency and Test-Isolation Protocol R0.1

- **ID:** RINOVYX-PR156-CONCURRENCY-PROTOCOL-001
- **Revision:** R0.1
- **Date:** 2026-12-07
- **Status:** DRAFT — TEST SPECIFICATION ONLY; NOT FOUNDER-APPROVED
- **Target:** PR #156, Migration 038
- **Exact reviewed head:** `da85ba7ae02310d40dbdab4ed6642e7f222a5961`

## 1. Purpose and limits

This protocol converts the remaining concurrency and runtime-role findings into deterministic PostgreSQL acceptance tests. It is not evidence that the tests have been implemented or passed. It does not authorize database provisioning, migration execution, deployment, role creation in staging, or merge.

The required security boundary is commit-based: once an external identity lifecycle transition commits, no subsequent session creation, lookup, touch, or refresh persistence may accept the old lifecycle version or user generation. An operation already in flight before that commit may finish its current database statement, but the transition must revoke/invalidate the session atomically before its own commit becomes visible.

## 2. Verified implementation facts

- Session creation begins a transaction and calls `lock_active_external_identity_lifecycle`.
- That function locks the active lifecycle row `FOR SHARE`, then calls the internal helper that locks the user row `FOR UPDATE`.
- The lifecycle transition trigger uses the same lifecycle-row then user-row order, advances the user's session security generation, and the AFTER trigger revokes sessions and clears refresh reservations.
- `findActive` and `touch` check both lifecycle version and user generation.
- Refresh selection, reservation, and final persistence also check lifecycle version and generation.
- Provider refresh is performed outside a checked-out PostgreSQL transaction; final persistence is conditional and fails if the session was revoked or generation/version changed.
- Existing integration coverage includes suspension-first/login-second lock contention and suspension during an already in-flight provider refresh.

## 3. Required deterministic tests

### PR156-CT-01 — Session creation wins the lock first

**Goal:** prove the reverse serialization order.

1. Create one user, one active external identity, and a dedicated two-connection test fixture.
2. On connection A, begin a transaction and execute the same lifecycle lock function used by `PostgresWebSessionStore.create`; retain the returned lifecycle version and generation.
3. Pause A at a test barrier while it retains the lifecycle SHARE lock and user UPDATE lock.
4. On connection B, begin the lifecycle suspension update.
5. Observe B waiting on the lifecycle row lock using `pg_stat_activity` or a deterministic lock-observation helper; do not use a fixed sleep as proof.
6. On A, insert the session row with the captured version/generation and commit.
7. Allow B to continue and commit the suspension.
8. Assert the created session has `revoked_at IS NOT NULL`, its refresh reservation is cleared, and the session store rejects it after B commits.

**Pass condition:** no session created under the prior active lifecycle remains usable after the transition commits.

### PR156-CT-02 — Lookup and touch across transition commit

**Goal:** verify the commit boundary for read and activity-extension paths.

1. Create a valid session and confirm lookup and touch succeed before suspension.
2. Commit a lifecycle suspension on a separate connection.
3. Start fresh `findActive` and `touch` operations after the suspension commit.
4. Assert lookup returns null and touch returns false.
5. For an in-flight touch variant, begin touch while the transition is uncommitted, allow either valid database serialization, commit the transition, then assert a new lookup and touch fail and the row is revoked.

**Pass condition:** no operation initiated after the transition commit accepts or extends the old session. A touch that began before commit may complete before the transition; the transition must revoke the row atomically before its commit.

### PR156-CT-03 — Refresh reservation races the lifecycle transition

**Goal:** cover the gap before provider refresh has started.

1. Create an expired-access-token session with a valid refresh token.
2. Use two connections and barriers to pause the refresh path around its initial selection/reservation.
3. Run suspension so that it commits before reservation, then assert reservation affects zero rows and the provider callback is not called.
4. In a second ordering, allow reservation to commit first, then commit suspension before the provider callback returns.
5. Return a syntactically valid rotated token from the provider callback.
6. Assert final persistence affects zero rows, the old session remains revoked, and the rotated token is not stored.

**Pass condition:** a refresh reservation that loses to a committed lifecycle transition cannot be created; a refresh already reserved before the transition cannot persist after it.

### PR156-CT-04 — Multiple identities for one user

**Goal:** prove per-user generation serialization and absence of deadlock.

1. Create one user with two active external identities and one session per identity.
2. Start two lifecycle status changes for the two identities on separate connections, using a barrier to overlap their user-row lock acquisition.
3. Require both transactions to finish within a bounded test timeout without deadlock.
4. Verify generation increments once per committed status transition, no increment is lost, and all sessions tied to the affected user are invalidated.
5. Create fresh sessions only for identities that remain active; verify they capture the final generation and are usable.

**Pass condition:** no lost generation increment, deadlock, or stale session acceptance.

### PR156-CT-05 — Runtime database role grants

**Goal:** verify the actual intended application role rather than only the CI test role.

1. In a disposable PostgreSQL database, create `infinyx_app` before applying migrations, using the intended non-owner, non-superuser, `NOBYPASSRLS` attributes.
2. Apply migrations through 038.
3. Assert `has_function_privilege('infinyx_app', ...)` is true for:
   - `public.lock_active_external_identity_lifecycle(uuid, text, text)`;
   - `public.user_session_security_generation_matches(uuid, integer)`.
4. Assert it is false for:
   - `public.lock_user_session_security(uuid, uuid)`;
   - trigger-only functions `public.lock_user_before_external_identity_lifecycle_transition()` and `public.revoke_user_sessions_after_external_identity_lifecycle_transition()`.
5. Assert the role is not table owner, superuser, or BYPASSRLS and has only the required table privileges.
6. Repeat in a disposable database where the role is created after Migration 038; apply the runbook's two explicit grants and repeat the same catalog assertions.

**Pass condition:** both supported role-creation orders are explicitly verified and the internal helper remains inaccessible.

## 4. Test fixture isolation finding

The integration test creates random users and external identities. Its current cleanup removes web-session rows, but the external identity foundation deliberately makes identity records immutable and uses restrictive foreign keys. Therefore ordinary fixture cleanup cannot simply delete the identity/user rows.

This is not a demonstrated production defect. It means the integration suite must run against a disposable database that is recreated for the test job, or use a dedicated isolated schema/database lifecycle. CI currently provisions a PostgreSQL service for the job and applies migrations in that job; retain this isolation property. Do not weaken production immutability triggers merely to clean test fixtures.

## 5. Determinism requirements

- Use separate PostgreSQL connections for concurrent actors.
- Use explicit barriers or observable lock waits; a sleep alone is not synchronization evidence.
- Bound all waits and fail with diagnostic query state on timeout.
- Use unique user, issuer, subject, session and correlation identifiers.
- Assert both row state and public session-store behavior.
- Ensure provider callbacks are controlled by promises/barriers and record whether they were invoked.
- Run tests with the same restricted database role used by the runtime path.
- Do not infer production role grants from a different role's privileges.

## 6. Closure criteria

The concurrency portion can be marked closed only after CT-01 through CT-04 pass on PostgreSQL in CI at the exact candidate SHA. The runtime-role gate can be closed only after CT-05 passes for the intended `infinyx_app` role in a disposable CI database and the same grants are verified in staging before authenticated traffic is enabled.

A green CI run that omits these tests does not close these gates. A test specification is not test evidence.

## 7. Non-authorization statement

This protocol does not authorize merge, release, deployment, staging provisioning, persistent database creation, secret creation, live migration, production traffic, provider activation, or financial operations. PR #156 remains Open / Draft / Unmerged until the exact final head is independently reviewed and the Founder separately approves the next action.
