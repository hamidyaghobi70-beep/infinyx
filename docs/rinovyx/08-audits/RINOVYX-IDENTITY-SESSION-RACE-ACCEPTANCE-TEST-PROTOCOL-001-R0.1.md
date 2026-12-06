# RINOVYX Identity Session Race Acceptance Test Protocol R0.1

- **ID:** RINOVYX-IDENTITY-SESSION-RACE-AT-001
- **Revision:** R0.1
- **Date:** 2026-12-07
- **Status:** DRAFT — TEST SPECIFICATION ONLY; NOT EXECUTED; NOT FOUNDER-APPROVED
- **Target source baseline:** PR #143 head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`

## 1. Purpose and non-claims

This protocol converts the identity lifecycle/session findings into deterministic PostgreSQL acceptance tests. It is a specification, not test evidence. No source code or test code was changed and no database was connected or queried for this document.

The tests must use real PostgreSQL with at least two independently checked-out connections (preferably two pools), deterministic synchronization barriers, and the same isolation level and database role intended for runtime. Do not simulate concurrency only with a mocked Pool or a single sequential connection.

## 2. Security invariant

For an external identity lifecycle generation (G):
- a session created under (G) may be accepted only while the identity remains active at (G);
- any authentication-invalidating transition must atomically advance the generation or establish an equivalent durable revocation barrier;
- a later transition back to active must not make a session from an earlier generation valid;
- only a new authentication after the transition may create a session carrying the new generation;
- a failed or uncertain transition must not leave a session accepted under stale identity state.

A status-only check is insufficient if reactivation can restore the same predicate for an old session.

## 3. Test fixture requirements

For each test:
1. Create a unique user and external identity through the normal schema path so lifecycle initialization triggers run.
2. Create at least one authenticated web session through `PostgresWebSessionStore`.
3. Use a dedicated administrative connection only for fixture setup and read-only assertions; execute application operations under the intended restricted runtime role.
4. Use two independent clients/connections for the concurrent actors. Avoid sharing one checked-out connection between the actors.
5. Use explicit Promise barriers or PostgreSQL advisory/test coordination locks to control the interleaving. Avoid timing-only sleeps.
6. Capture lifecycle status/version, session row state, Outbox state, and the exact authentication result after each phase.
7. Clean up fixture rows in `finally` without bypassing production behavior during the assertion phase.

The test harness must fail, not silently skip, in the required security-integration CI job when its dedicated PostgreSQL URL is missing. Local optional skip behavior may remain, but required CI must assert the environment prerequisite.

## 4. Acceptance cases

### IDR-AT-01 — Suspend then reactivate does not revive an old session

**Setup:** Create active identity at generation/version (G), create session S1 and verify S1 is accepted.

**Action:** Suspend identity and commit. Verify S1 is rejected. Reactivate identity and commit. Recheck S1.

**Pass:** S1 remains rejected after reactivation; its stored generation differs from the current identity generation or its revocation marker is set. A newly authenticated S2 under the new generation is accepted.

**Fail:** S1 becomes accepted again solely because lifecycle status returned to active.

### IDR-AT-02 — Session creation races with suspension

**Actors:** A = session creation; B = lifecycle suspension.

**Interleaving A:** Begin the session-create operation and pause at a deterministic point after it has begun but before its final insert/commit.

**Interleaving B:** Execute suspension and commit.

**Resume A:** Allow the session-create operation to complete.

**Pass:** Either A linearizes before B and the newly created session is immediately invalidated by B before any later authentication succeeds, or A observes the new generation/status and refuses creation. There must be no committed session that remains usable after B commits.

Repeat with the opposite lock acquisition order. The expected result must be deterministic and documented.

### IDR-AT-03 — Suspension races with active-session lookup/touch

Create S1, then coordinate a lookup/touch and suspension using two connections.

**Pass:** Once suspension commits, every subsequent lookup/touch rejects S1. No stale read may authorize a later request after the transition's commit boundary.

### IDR-AT-04 — Suspension during provider refresh

Create an expired session with a single-use refresh token. Actor A reserves refresh and pauses while the provider callback is in flight. Actor B suspends identity and commits. Resume A with a rotated token bundle.

**Pass:** The final persistence step does not make the session usable or persist credentials under the stale generation. The old session remains invalid after reactivation. An uncertain provider outcome must preserve safe replay semantics; do not clear a refresh reservation blindly if the provider may have consumed a single-use token.

### IDR-AT-05 — Concurrent suspend/reactivate and old-session access

Use three independent actors: lifecycle transition, reactivation, and old-session lookup. Run multiple controlled orderings.

**Pass:** There is no ordering in which an old-generation session is accepted after reactivation. Current status alone must not restore old-session validity.

### IDR-AT-06 — Outbox production and completion atomicity

If the design uses an identity Outbox:
- lifecycle transition and Outbox insertion must commit or roll back together;
- the session barrier must reject while the matching row is pending;
- successful completion must revoke sessions and mark the Outbox row complete atomically;
- injected failure between session revocation and completion marker must roll back both;
- concurrent completion calls must produce one effective completion and no duplicate side effects.

**Pass:** no committed transition exists without its required revocation barrier; no completed marker exists while eligible old sessions remain unrevoked.

### IDR-AT-07 — Runtime role and trigger enforcement

Run lifecycle and session operations under the exact intended runtime/worker role, not the migration owner or superuser.

**Pass:** required operations succeed with least privilege; direct unauthorized writes to lifecycle, generation, event and Outbox integrity fields fail; trigger/function execution works with verified effective privileges.

### IDR-AT-08 — Missing or malformed generation metadata

Attempt session creation and authentication with missing, null, stale, or mismatched generation metadata.

**Pass:** all invalid cases fail closed. There is no fallback to status-only authorization.

## 5. Required concurrency schedule evidence

For every race case, record:
- transaction/connection identifiers for actor A and B;
- exact barrier reached and released;
- transaction begin/commit/rollback order;
- isolation level;
- lifecycle status and generation before/after;
- session generation and `revoked_at` before/after;
- Outbox row identity and completion state if applicable;
- result returned by each application method;
- final direct database assertions from the admin connection.

Do not accept a test that merely asserts SQL text contains `status = 'active'` or `NOT EXISTS (pending Outbox)`; those are predicate-shape checks, not concurrency proof.

## 6. Implementation design decision required before test coding

The implementation team must select and document one coherent invalidation mechanism:
1. **Generation-based:** add a monotonic identity security generation; persist the generation on each web session; validate it on create, lookup/touch and refresh persistence; advance it atomically on every authentication-invalidating transition. Reactivation must not decrement or reset it.
2. **Transactional Outbox/session revocation:** atomically create an identity Outbox row for every invalidating transition, ensure a reliable consumer completes it, and preserve the pending barrier through reactivation until completion.
3. **Equivalent database-enforced mechanism:** demonstrate the same permanent invalidation and concurrency properties with explicit PostgreSQL semantics and tests.

A hybrid is acceptable only if ownership and ordering are unambiguous. Do not add a generation column without migrating all session read/write paths and existing session rows safely.

## 7. Acceptance gate

The identity/session concurrency area cannot pass review until:
- IDR-AT-01 through IDR-AT-08 are implemented and pass on real PostgreSQL;
- required CI runs them as a non-skippable job;
- tests use the intended least-privilege role;
- migration up-path and data-bearing rollback policy are reviewed;
- failure-injection and two-connection race logs are retained as evidence;
- source review confirms no route or background path bypasses generation/revocation checks.

## 8. Current evidence status

- Existing `test/security/session-store-refresh.integration.test.ts` tests durable refresh reservation, concurrent refresh suppression and connection loss during provider refresh. It does not race identity lifecycle changes against session creation/lookup or prove stale-session rejection after reactivation.
- Existing `test/security/session-store.test.ts` includes SQL predicate assertions for active lifecycle and pending Outbox checks. Those tests are not a substitute for real-PostgreSQL race tests.
- Migration 008 maintains a lifecycle `version` and immutable event history, but the inspected web-session schema (Migration 006) has no identity lifecycle version/generation column.
- The identity Outbox producer and consumer are not established by the inspected PR #143 source tree; see the separate identity Outbox/BFF wiring audit.

**Decision: HOLD — SPECIFICATION ONLY. No acceptance test has been executed or passed.**

## 9. Evidence references

- `migrations/006_web_sessions.cjs`
- `migrations/008_external_identity_lifecycle.cjs`
- `migrations/010_external_identity_link_workflow.cjs`
- `migrations/015_database_owned_session_revocation_completion.cjs`
- `migrations/016_durable_session_refresh_reservation.cjs`
- `src/web/session-store.ts`
- `src/web/oidc-bff.ts`
- `test/security/session-store.test.ts`
- `test/security/session-store-refresh.integration.test.ts`
- `test/security/oidc-bff.test.ts`
- Exact source baseline: PR #143 head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`.
