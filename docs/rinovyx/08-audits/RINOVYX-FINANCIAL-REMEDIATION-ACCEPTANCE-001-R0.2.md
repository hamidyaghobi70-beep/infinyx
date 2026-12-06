# RINOVYX — Financial Remediation Acceptance Addendum

- Document ID: RINOVYX-FIN-REMEDIATION-001
- Revision: R0.2
- Status: DRAFT — READ-ONLY AUDIT ADDENDUM; NOT FOUNDER-APPROVED
- Supersedes: No. Read together with R0.1.
- Evidence baseline: PR #143 head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`
- Documentation branch: `docs/rinovyx-documentation-reorganization`
- Review date: 2026-12-07

## 1. Purpose

This addendum sharpens the migration rollback risk classification and specifies the required order of remediation and proof. It does not change application code, migration code, PRs, or runtime resources. R0.1 remains the full financial acceptance matrix and evidence inventory; this revision records corrections and additional acceptance requirements.

## 2. Corrected migration rollback classification

A migration rollback is not safe merely because an operations document prohibits destructive rollback. The `down` function itself must fail closed when retained information would be lost, or the migration must be explicitly forward-only with a separately tested recovery route.

| Migration | Confirmed down-path risk | Priority for persistent financial data | Required closure evidence |
|---|---|---|---|
| 030 | Drops ledger, assessments, statements, settlement items, payment submissions, suspensions and reminder history without a data guard. | P0 | Populated-table rollback refusal; prove no row/schema mutation on refusal; forward-recovery rehearsal. |
| 031 | Removes payment idempotency uniqueness protection and the idempotency-key column. | P0 for retained payment history; otherwise P1 only on a disposable, empty database | Refuse rollback when payment submissions exist; verify keys and uniqueness remain intact. |
| 032 | Drops dispute history without a data-presence guard. | P0 | Populated-dispute rollback refusal; verify all dispute records and references remain intact. |
| 033 | Checks for adjustment/allocation rows and refuses destructive rollback when populated. | Existing guarded behavior — preserve | Regression test both populated refusal and empty-database rollback. Note: this guard does not protect dispute rows from the subsequent 032 down step. |
| 034 | Drops rate-history table without a data guard; no DB trigger prevents UPDATE/DELETE in the migration. | P0 | Populated-rate rollback refusal; DB-level immutability or independently proven restricted grants; negative UPDATE and DELETE tests. |
| 035 | Rewrites `minimum_until` to at least `suspended_at` before dropping `cutoff_at`. | P1 validation | Data-bearing rollback test proving the transformed legacy invariant and documenting the intentionally lossy detail, if any. |
| 036 | Drops `disputed_amount_minor_units`; nonzero dispute amounts would be lost. | P0 when nonzero values exist; otherwise P1 | Refuse rollback if any non-default/nonzero amount exists; verify retained values after refusal. |
| 037 | Drops `submitted_by_user_id`; payment actor-attribution evidence would be lost. | P0 when populated; otherwise P1 | Refuse rollback when attribution exists; prove submitter/verifier audit evidence remains intact. |
| 038 | Forward-only down path raises rather than reversing the session-security generation/lifecycle safeguards. | Forward-only; no destructive down permitted | Keep the refusal test and verify runtime EXECUTE grants before authenticated staging traffic. |

**Rollback chain dependency:** PostgreSQL migration rollback runs in reverse migration order. Migration 033's data guard runs before 032. Even if 033 safely refuses only when adjustment/allocation rows exist, it does not protect a database containing dispute rows but no adjustments. Migration 032 therefore needs its own dispute-row guard. The same principle applies independently to every migration that drops retained information.

## 3. Database-level immutability gap — Migration 034

The existing API appends rate versions, and the reviewed PostgreSQL integration test proves that a versioned rate is applied to an assessment and ledger metadata. The test role is granted SELECT and INSERT only. This is positive evidence for that test role, not proof of the actual future runtime role.

Acceptance must be met by at least one independently verifiable database control:
1. A trigger that rejects UPDATE and DELETE on rate-history rows; or
2. A documented, catalog-verified runtime privilege model proving the runtime role cannot UPDATE, DELETE, TRUNCATE, alter the table, disable the trigger, or assume a more privileged role.

Regardless of implementation choice, add PostgreSQL negative tests for UPDATE and DELETE under the actual restricted application-role model. Do not describe the current API as exploitable without evidence of an accessible mutation path.

## 4. Financial transaction acceptance — exact remaining tests

R0.1 FIN-AT-01 through FIN-AT-07 remain in force. The following distinctions are important:

- FIN-AT-01/02: unit tests prove rollback behavior at the tenant transaction and audit-sink boundaries, but do not prove a financial route leaves no partial business, ledger and audit records when an injected write fails mid-operation.
- FIN-AT-03: settlement-close concurrency coverage exists; deterministic mid-materialization failure atomicity is still missing.
- FIN-AT-04: same-key sequential replay is covered; two simultaneous submissions with different idempotency keys for one statement remain untested.
- FIN-AT-05: row locking and state checks exist; a concurrent Verify-versus-Reject race test remains untested.
- FIN-AT-06: payment-submission replay is not equivalent to repeated/concurrent Verify idempotency; verify-specific duplicate-effect testing remains missing.
- FIN-AT-07: rollback failure/client discard is directly covered by transaction-boundary tests.

Use deterministic PostgreSQL failpoints/constraints and concurrency barriers. For each failure/race, inspect persisted rows after the request using an independent test connection. Assert ledger and audit cardinality, statement/payment state, allocation rows and absence of partial writes. Never add production fail-open test hooks.

## 5. Runtime role and Migration 038 prerequisites

There is no provisioned Staging PostgreSQL instance in the reviewed environment. Consequently, actual `infinyx_app` role attributes, ownership, memberships and effective grants are **UNVERIFIED**; test-role settings must not be represented as runtime proof.

Before authenticated Staging traffic, capture and review catalog evidence proving the runtime role is not superuser, owner or BYPASSRLS, and cannot mutate protected financial/audit history or disable controls. Confirm only required grants exist.

Migration 038 requires EXECUTE for the restricted runtime role on:
- `public.lock_active_external_identity_lifecycle(uuid, text, text)`
- `public.user_session_security_generation_matches(uuid, integer)`

If `infinyx_app` is created after Migration 038, grant those two functions before authenticated traffic. Keep `public.lock_user_session_security(uuid,uuid)` non-executable by the runtime role.

## 6. Remediation sequence and merge-readiness gates

1. **Migration safety first:** add fail-closed protection for 030, 031, 032, 034, 036 and 037; retain 033's guard; test 035's data transformation; retain 038 as forward-only.
2. **Rate history protection:** implement and test immutable rate history, including negative UPDATE/DELETE under restricted role.
3. **Financial atomicity:** close FIN-AT-01, FIN-AT-02 and FIN-AT-03 with integrated PostgreSQL failure-injection tests.
4. **Race and replay safety:** close FIN-AT-04, FIN-AT-05 and FIN-AT-06 with deterministic concurrency/idempotency tests.
5. **Migration rehearsal:** run the complete 030–038 up chain, populated rollback refusal tests, recovery rehearsal, and re-application only on disposable synthetic PostgreSQL.
6. **Runtime-role proof:** only after Staging is separately authorized and provisioned, verify the actual runtime role and Migration 038 grants before any authenticated traffic.
7. **Independent audit:** audit the exact resulting commit SHA, migration diffs, tests and CI. A passing CI run alone does not close these gates.

## 7. Current disposition and authorization

Disposition remains **HOLD — REVISE REQUIRED** for financial migration safety and the integrated transaction acceptance gaps. This is not a finding that all financial flows are broken; substantial PostgreSQL end-to-end coverage exists, while the listed targeted cases remain unproven.

This addendum:
- authorizes no code or migration changes;
- does not approve PR #143 or PR #156;
- does not authorize merge, release, deployment, Staging provisioning or migration execution;
- does not authorize real customer data, provider activation or financial operations;
- does not authorize paid infrastructure.

Any implementation outside the already separately authorized Migration 038 scope requires Founder approval. Merge and deployment remain separate Founder decisions.
