# RINOVYX Identity Lifecycle Session Race and Reactivation Gap R0.1

- **ID:** RINOVYX-IDENTITY-SESSION-RACE-GAP-001
- **Revision:** R0.1
- **Date:** 2026-12-07
- **Status:** DRAFT — READ-ONLY SOURCE AUDIT; HOLD; NOT FOUNDER-APPROVED
- **Baseline:** PR #143 head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`

## 1. Executive finding

**HOLD — the code rechecks account and identity lifecycle state at session creation, session lookup/touch and token-refresh persistence, but the inspected paths do not serialize lifecycle transitions with session creation or maintain a monotonic per-identity session generation. Combined with the missing identity Outbox producer identified in the preceding audit, a suspended identity can potentially have an old session become usable again after reactivation.**

This is a source-level concurrency and lifecycle finding. No live PostgreSQL race was executed, so the exact interleaving is a testable risk, not a claimed observed production exploit.

## 2. Relevant lifecycle rules

Migration 008 allows:
- `active -> suspended`;
- `active -> revoked`;
- `suspended -> active`;
- `suspended -> revoked`;
- no transition out of `revoked`.

The transition guard increments `version` by one and requires actor/reason/correlation metadata. The lifecycle audit trigger appends an event. It does not enqueue an identity-session revocation request and does not update a session-generation value used by session authentication.

## 3. Session creation and login callback

The OIDC callback first queries for an active external identity and active internal account, with no pending account or identity Outbox row. It then calls `sessions.create()` as a separate database operation.

The PostgreSQL session-store INSERT is stronger than relying on the earlier callback query: its `INSERT ... SELECT` independently requires:
- active account status;
- matching issuer/subject identity;
- active identity lifecycle status;
- no pending account-security Outbox row;
- no pending identity Outbox row.

However, this is a single statement snapshot check, not a transaction that locks the lifecycle row in coordination with the lifecycle transition. No `SELECT ... FOR UPDATE/SHARE`, advisory lock, generation compare-and-swap or common per-user serialization protocol is visible in this path.

At PostgreSQL READ COMMITTED, if the session INSERT statement takes its snapshot while the lifecycle row is still active, it can pass that predicate while a concurrent lifecycle UPDATE is in progress. A later suspension can commit after the session insert. The normal session lookup then rejects the session while status is suspended, but, because no identity Outbox row or session-generation bump is shown, a later reactivation can make that same unrevoked session pass the active-status predicate again.

The source review does not prove that a public application route currently performs lifecycle suspension/reactivation; the production BFF composition inspected in the previous audit does not expose identity link/unlink handlers. The database state machine nevertheless permits the transition, so the persistence/authentication boundary must be safe independently of route exposure.

## 4. Existing-session checks

`PostgresWebSessionStore.findActive()` and `touch()` require active account and identity status and no pending rows in either Outbox. This fails closed while the identity is inactive or an Outbox request is pending.

Those checks are state-based, not generation-based. They do not compare the session's creation generation to a current identity lifecycle generation, and they do not require `revoked_at` to have been set by an identity lifecycle transition. Consequently, status returning to active can satisfy the same predicates for a previously created session.

The account-security path is different: its trigger writes a pending Outbox row on transitions, including recovery, so the session barrier remains until completion. The identity path has no equivalent producer in the inspected Migration 008/010 chain.

## 5. Refresh concurrency

The refresh path has meaningful protections:
- it checks active account/identity and both pending Outboxes before selecting a refreshable session;
- it durably reserves refresh with `refresh_attempt_id` before the external provider request;
- the final token-bundle UPDATE rechecks active lifecycle, account status and pending Outboxes;
- if persistence fails uncertainly, it intentionally keeps the reservation to avoid replaying a potentially rotated single-use refresh token.

These checks reduce the chance of persisting refreshed credentials after a suspension has committed. However, the final UPDATE is still a separate statement and does not lock or compare a monotonic identity generation. If lifecycle status changes during the provider call, the final UPDATE may affect zero rows. The current code returns null on that persistence conflict and leaves the durable refresh reservation in place. That reservation prevents another refresh attempt because the initial refresh SELECT requires `refresh_attempt_id IS NULL`; it is not itself a general session-authentication revocation marker, because `findActive()` and `touch()` deliberately allow a session with a pending refresh reservation.

Therefore the refresh reservation must not be mistaken for lifecycle revocation. The stale-session reactivation issue remains unless the identity transition itself revokes sessions or invalidates a stored generation.

## 6. Test coverage located

The inspected tests cover:
- mocked OIDC callback denial when identity lifecycle is revoked/missing;
- SQL predicate assertions for active identity/account and pending Outbox checks;
- session-store unit tests for fail-closed status/Outbox predicates;
- PostgreSQL refresh integration tests for single durable refresh reservation, concurrent refresh suppression, and connection loss during provider refresh.

The inspected test tree did not contain a real-PostgreSQL test that races identity lifecycle UPDATE against session INSERT, touch, lookup or refresh persistence. It also did not contain the critical sequence:
1. create an authenticated session for an active identity;
2. suspend the identity;
3. prove the old session is rejected;
4. reactivate the identity;
5. prove the old session remains rejected;
6. prove only a newly authenticated session can become active.

No real-PostgreSQL test was found for concurrent lifecycle transition versus callback/session creation, or for session generation/version enforcement.

## 7. Required closure gates

1. Introduce a database-enforced, monotonic identity authentication generation or equivalent invalidation marker that is captured in each session and checked on every session authentication/touch/refresh path.
2. Ensure lifecycle transitions that invalidate authentication atomically advance the generation and/or enqueue a durable identity revocation request in the same transaction.
3. Ensure a transition back to active never restores validity of a session created under an earlier lifecycle generation.
4. Serialize session creation with lifecycle transitions using a documented common locking protocol or an equivalent database-level compare-and-swap design. Avoid relying only on two independent READ COMMITTED predicates.
5. Add PostgreSQL integration tests with two independent connections and deterministic barriers for session INSERT versus suspend, suspend versus refresh reservation, suspend during provider refresh, and suspend/reactivate versus old-session lookup.
6. Add the end-to-end suspend/reactivate stale-session regression test described above.
7. Decide and test how an abandoned `refresh_attempt_id` is safely recovered after a lifecycle conflict or uncertain provider result; do not clear it blindly if a single-use refresh token may have rotated.
8. Keep the account-security Outbox and identity Outbox lifecycle distinct; close the missing identity producer and consumer gaps before relying on identity Outbox predicates.
9. Verify isolation level, actual Runtime DB role, relevant row/table privileges and effective trigger/function behavior in the intended staging database before operational approval.

## 8. Decision

**HOLD — IDENTITY LIFECYCLE / SESSION SERIALIZATION AND REACTIVATION SAFETY NOT APPROVED.**

The implementation has useful repeated state predicates and durable refresh reservation semantics. Those controls do not prove serialization between identity lifecycle changes and session creation, nor permanent invalidation across suspension/reactivation. A monotonic session-generation check and real PostgreSQL race tests are required before this area can pass review.

No live database was queried. No code, migration, grant, role, worker, deployment or runtime configuration was changed. No PR was merged and no operational action was performed.

## 9. Evidence reviewed

- `migrations/008_external_identity_lifecycle.cjs` — lifecycle transitions, version increment and audit trigger.
- `migrations/010_external_identity_link_workflow.cjs` — identity Outbox schema, without a producer trigger.
- `migrations/013_account_session_revocation_outbox.cjs` and `migrations/014_account_recovery_workflow.cjs` — account-security Outbox producer behavior.
- `src/web/oidc-bff.ts` — callback identity/account check followed by session creation.
- `src/web/session-store.ts` — session INSERT, findActive, touch, durable refresh reservation and final refresh persistence predicates.
- `src/web/security-bff.ts` and `src/api/authenticated-app.ts` — actual BFF/API composition.
- `test/security/oidc-bff.test.ts` — mocked inactive-identity callback rejection.
- `test/security/session-store.test.ts` — predicate and refresh unit tests.
- `test/security/session-store-refresh.integration.test.ts` — PostgreSQL refresh reservation/concurrency/connection-loss tests.
- Exact source baseline: PR #143 head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`.
