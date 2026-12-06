# RINOVYX Identity Revocation Producer and BFF Wiring Gap R0.1

- **ID:** RINOVYX-IDENTITY-REVOCATION-PRODUCER-GAP-001
- **Revision:** R0.1
- **Date:** 2026-12-07
- **Status:** DRAFT — READ-ONLY SOURCE AUDIT; HOLD; NOT FOUNDER-APPROVED
- **Baseline:** PR #143 head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`

## 1. Executive finding

**HOLD — the identity-session revocation Outbox is defined and checked by session authentication, but the inspected PR #143 application composition does not demonstrate a producer or a completion consumer. Identity link/unlink handler contracts and generic routing tests are not proof that those handlers are implemented or mounted in the production BFF.**

This is a more specific finding than the previous general Outbox consumer review. It separates the account-security Outbox, which has a database trigger producer, from the identity-session Outbox, for which no producer was found in the inspected migration and runtime wiring.

## 2. Identity Outbox schema is not a producer

Migration 010 creates `identity_session_revocation_outbox`, keyed to `identity_security_audit_events`, with a one-pending-row-per-user partial unique index, pending-time index, attempts/error fields and an update guard.

However, the inspected Migration 010 defines no INSERT trigger or function that writes this Outbox. Its only trigger in this area guards updates to Outbox rows. Migration 008's `record_external_identity_lifecycle_transition()` inserts an append-only lifecycle event after status changes; its body does not insert into `identity_session_revocation_outbox`.

By contrast, Migration 013 creates an explicit producer for the account-security Outbox, and Migration 014 replaces that producer to cover every account-security transition including recovery to active. The identity Outbox does not have an equivalent producer in the inspected migrations.

## 3. BFF route contracts versus actual runtime composition

The repository contains `src/web/bff-server.ts`, whose generic `BffRouteHandlers` interface and dispatcher describe routes for reauthentication, identity link, identity unlink and account recovery. Its test, `test/security/bff-server.test.ts`, supplies mock callbacks that simply return HTTP 204; it proves generic dispatch behavior only.

The actual production composition follows a different path:
- `src/api/authenticated-app.ts` mounts `createSecurityBffMiddleware()`.
- `src/web/security-bff.ts` constructs `createOidcBffHandlers()` and its dispatcher exposes only login, callback, session and logout.
- `src/web/oidc-bff.ts` returns those four implemented handlers; no identity-link, identity-unlink or lifecycle-transition handler is present in the inspected implementation.
- `test/security/oidc-bff.test.ts` fills the additional handler slots with 404 stubs when creating its generic test server. Those stubs do not exercise identity link/unlink business logic.

The authenticated API router also does not mount identity-management routes. Therefore the generic route contract and mock dispatch tests must not be represented as an operational identity link/unlink feature.

## 4. Security consequence and scope

The session store and OIDC login query reject sessions when an identity lifecycle row is not active or when an identity Outbox row is pending. This is fail-closed while the identity remains suspended/revoked or while a pending row exists.

The lifecycle state machine in Migration 008 permits `active -> suspended` and `suspended -> active`, while `revoked` is terminal. Because the inspected lifecycle-transition trigger does not enqueue an identity Outbox row, a suspended identity that is later reactivated could satisfy the session-store active-identity predicate again. Existing sessions associated with that identity are not shown to have been revoked by this lifecycle transition. This creates a potential stale-session reactivation path if the lifecycle transition is performed outside an additional, uninspected control.

This is a source-level risk statement, not proof that an exposed API currently permits such a transition. The production BFF inspected here does not expose the relevant identity-management handlers, and no live database or external operator workflow was inspected.

## 5. Completion path and privilege conditions

Migration 015 defines `complete_identity_session_revocation(uuid, uuid)`, revokes PUBLIC execution, and conditionally grants EXECUTE to `infinyx_app` only if that role exists at migration time. The function revokes the user's unrevoked web sessions and marks the selected Outbox row complete under a row lock.

No inspected production application call site or in-repository worker was found to call this function. The effective function owner, deployed role existence at migration time, effective ACL and any external consumer remain unverified. No live catalog evidence exists in this audit.

## 6. Required closure gates

1. Decide whether identity linking/unlinking and lifecycle suspension/reactivation are in current release scope. If not, keep them unavailable and document the scope boundary explicitly.
2. If in scope, implement and mount one reviewed identity-management service/route path; do not rely on the generic `BffRouteHandlers` interface or mock route tests.
3. Ensure identity state transitions that invalidate authentication create a durable revocation request atomically with the lifecycle/audit event, or use an equally strong database-enforced session-generation mechanism.
4. Ensure a transition back to active cannot revive old sessions. Add a real PostgreSQL test: create a session, suspend identity, verify rejection, reactivate identity, and prove the old session remains rejected while a newly authenticated session succeeds.
5. Implement and document the identity Outbox consumer, completion call, bounded retry/backoff, poison-row handling, monitoring and operator recovery.
6. Add integration tests for identity link, unlink, suspension, reactivation, pending Outbox, duplicate completion, competing completion and injected transaction failure under the intended least-privilege role.
7. Verify function owner, `search_path`, PUBLIC revoke, conditional Runtime grant, role membership and effective function/table ACL from the live database before operational acceptance.
8. Keep the identity Outbox and account-security Outbox as separate producer/consumer chains in the architecture and tests.

## 7. Decision

**HOLD — IDENTITY REVOCATION PRODUCER, BFF WIRING AND STALE-SESSION REACTIVATION NOT APPROVED.**

The account-security Outbox producer exists in the inspected migrations. The identity-session Outbox producer and its production link/unlink workflow are not proven. The current fail-closed identity-status check protects sessions while the identity remains inactive, but it does not by itself prove that old sessions stay invalid after a permitted reactivation.

No live database was queried. No code, migration, grant, role, worker, deployment or runtime configuration was changed. No PR was merged and no operational action was performed.

## 8. Evidence reviewed

- `migrations/008_external_identity_lifecycle.cjs` — lifecycle state machine and audit trigger; no identity Outbox insert in the inspected transition function.
- `migrations/010_external_identity_link_workflow.cjs` — identity Outbox schema and update guard; no producer trigger in this migration.
- `migrations/011_external_identity_unlink_audit.cjs` — audit event constraint extension for unlink events; no Outbox producer.
- `migrations/013_account_session_revocation_outbox.cjs` and `migrations/014_account_recovery_workflow.cjs` — distinct account-security Outbox producer path.
- `migrations/015_database_owned_session_revocation_completion.cjs` — database-owned completion functions and conditional Runtime grants.
- `src/web/session-store.ts` — identity lifecycle and pending identity Outbox predicates.
- `src/web/oidc-bff.ts` — actual implemented OIDC login/callback/session/logout handlers.
- `src/web/security-bff.ts` — actual mounted BFF dispatcher; only four OIDC handlers are exposed.
- `src/web/bff-server.ts` and `test/security/bff-server.test.ts` — generic route contract and mock dispatch tests, not production identity handler implementation.
- `test/security/oidc-bff.test.ts` — additional handler slots are stubbed as 404 in test server setup.
- `src/api/authenticated-app.ts` and `src/api/rinovyx-authenticated-router.ts` — production middleware and authenticated API composition.
- Exact source baseline: PR #143 head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`.
