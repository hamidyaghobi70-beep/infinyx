# 08 — Audits

Independent technical audits, integrated reviews, findings, remediation evidence, and closure records.

## Current records

- [Documentation and project baseline R0.1](RINOVYX-DOCUMENTATION-AND-PROJECT-BASELINE-R0.1.md) — read-only baseline; not a release approval.
- [Release readiness and open findings R0.1](RINOVYX-RELEASE-READINESS-AND-OPEN-FINDINGS-R0.1.md) — consolidated review; release hold.
- [Financial remediation and acceptance matrix R0.1](RINOVYX-FINANCIAL-REMEDIATION-ACCEPTANCE-001-R0.1.md) — original financial transaction acceptance matrix and evidence inventory; draft, read-only, not Founder-approved.
- [Financial remediation acceptance addendum R0.2](RINOVYX-FINANCIAL-REMEDIATION-ACCEPTANCE-001-R0.2.md) — corrected rollback-risk classification for migrations 030–038, explicit dependency-chain safeguards, rate-history immutability, and ordered closure gates; draft, read-only, not Founder-approved.
- [Migration rollback remediation specification R0.1](RINOVYX-MIGRATION-REMEDIATION-SPEC-001-R0.1.md) — migration-specific fail-closed guard conditions and negative-test requirements for migrations 030–037, including an additional adjusted-dispute precondition for migration 033; draft, read-only, not Founder-approved.
- [Migration runner transaction semantics R0.1](RINOVYX-MIGRATION-TRANSACTION-SEMANTICS-001-R0.1.md) — confirms the repository's pinned node-pg-migrate 7.6.1 CLI shared-transaction default from version-pinned upstream source, and distinguishes atomic failure rollback from destructive successful down migrations; draft, read-only, not Founder-approved.
- [Migration rollback test matrix R0.2](RINOVYX-MIGRATION-ROLLBACK-TEST-MATRIX-001-R0.1.md) — corrected target-selection method for the pinned CLI, per-migration populated-data refusal tests, mandatory two-session guard-race coverage, schema/history preservation, and empty reverse-chain/re-apply rehearsal; test design only, draft, read-only, not Founder-approved.
- [Migration dependency and guard concurrency audit R0.1](RINOVYX-MIGRATION-DEPENDENCY-AND-GUARD-CONCURRENCY-001-R0.1.md) — confirms reverse dependency order 037→030, corrects unsupported arbitrary CLI filename selection, and identifies the need for write-conflicting locks before data-preservation predicates; draft, read-only, not Founder-approved.
- [Migration guard concurrency test addendum R0.2](RINOVYX-MIGRATION-GUARD-CONCURRENCY-TEST-ADDENDUM-001-R0.1.md) — records exact migration filenames/table identifiers, both writer-first and migration-first race protocols, lock-order acceptance, the 031 active-suspension invariant distinction, and dependency-valid synthetic fixture graphs; draft, read-only, not Founder-approved.
- [Migration guard acceptance protocol R0.1](RINOVYX-MIGRATION-GUARD-ACCEPTANCE-PROTOCOL-001-R0.1.md) — defines measurable two-session PostgreSQL acceptance criteria, lock-wait evidence, SQLSTATE contract, per-migration preservation assertions, and release gate; draft, read-only, not Founder-approved.
- [Database role separation audit R0.1](RINOVYX-DATABASE-ROLE-SEPARATION-AUDIT-001-R0.1.md) — confirms CI migration superuser use, missing enforced runtime/migrator credential split, limits of the integration-test role as evidence, and a least-privilege verification matrix; draft, read-only, not Founder-approved.
- [Database privilege and RLS boundary audit R0.1](RINOVYX-DATABASE-PRIVILEGE-AND-RLS-BOUNDARY-AUDIT-001-R0.1.md) — reviews FORCE RLS limits, runtime ownership/ACL evidence, PUBLIC and function execution boundaries, tenant transaction context, and required catalog/negative tests; draft, read-only, not Founder-approved.
- [Financial table privilege matrix R0.1](RINOVYX-FINANCIAL-TABLE-PRIVILEGE-MATRIX-001-R0.1.md) — proposes per-table Runtime API permissions, separate migrator/worker/test roles, mandatory denials, and catalog plus positive/negative acceptance tests; draft, read-only, not Founder-approved.
- [Financial data caller inventory R0.2](RINOVYX-FINANCIAL-CALLER-INVENTORY-001-R0.1.md) — inventories all API routers in the PR #143 baseline, including dispute, adjustment, suspension, customer and marketing callers; reminder-log worker and effective DB grants remain unverified; draft, read-only, not Founder-approved.
- [PostgreSQL financial test traceability R0.2](RINOVYX-POSTGRES-FINANCIAL-TEST-TRACEABILITY-001-R0.2.md) — traces financial routes and transaction boundaries to exact failure-injection points, concurrency scenarios and expected atomicity assertions; draft, read-only, not Founder-approved.
- [External identity session revocation audit 038 R0.1](RINOVYX-EXTERNAL-IDENTITY-SESSION-REVOCATION-AUDIT-038-R0.1.md) — independent audit of exact commit `6c317d6a4ff815a030718caac1d457bf6e6826b8`; pass with operational preconditions. The remediation branch is separate and unmerged.
- [External identity session revocation audit 038 R0.2](RINOVYX-EXTERNAL-IDENTITY-SESSION-REVOCATION-AUDIT-038-R0.2.md) — current-head independent audit of commit `da85ba7ae02310d40dbdab4ed6642e7f222a5961`; pass with operational preconditions. Confirms Runtime cannot directly execute the internal user-lock helper; Push and PR CI both passed 9/9. PR #156 remains Draft/Open/Unmerged.

- [Session revocation Outbox consumer and retry gap R0.1](RINOVYX-SESSION-REVOCATION-OUTBOX-CONSUMER-AND-RETRY-GAP-001-R0.1.md) — traces account-security Outbox production, database-owned completion, fail-closed session barriers, and the unproven in-repository consumer/retry lifecycle; read-only source audit, HOLD, not Founder-approved.

- [Identity revocation producer and BFF wiring gap R0.1](RINOVYX-IDENTITY-REVOCATION-PRODUCER-AND-BFF-WIRING-GAP-001-R0.1.md) — distinguishes account-security Outbox production from the identity Outbox schema, identifies the unmounted identity link/unlink handler gap and potential stale-session reactivation; read-only source audit, HOLD, not Founder-approved.

- [Identity lifecycle session race and reactivation gap R0.1](RINOVYX-IDENTITY-LIFECYCLE-SESSION-RACE-AND-REACTIVATION-GAP-001-R0.1.md) — analyzes lifecycle/session interleavings, callback and session-store rechecks, refresh reservation behavior, and stale-session reactivation risk; read-only source audit, HOLD, not Founder-approved.

- [Identity session race acceptance test protocol R0.1](RINOVYX-IDENTITY-SESSION-RACE-ACCEPTANCE-TEST-PROTOCOL-001-R0.1.md) — deterministic real-PostgreSQL test cases for suspend/reactivate, session creation/lookup races, refresh, Outbox atomicity and least-privilege runtime; specification only, not executed, HOLD.

- [PR #156 identity session revocation test coverage addendum R0.1](RINOVYX-PR156-IDENTITY-SESSION-REVOCATION-TEST-COVERAGE-ADDENDUM-R0.1.md) — independent review of Migration 038 and real-PostgreSQL tests; stale-session remediation assessed PASS WITH TEST/OPERATIONAL GAPS, PR remains Draft/Unmerged and not approved.

- [PR #156 concurrency and test-isolation protocol R0.1](RINOVYX-PR156-CONCURRENCY-AND-TEST-ISOLATION-PROTOCOL-001-R0.1.md) — deterministic PostgreSQL acceptance tests for both lock orders, lookup/touch, refresh reservation, multi-identity contention, runtime-role grants and disposable test isolation; specification only, not test evidence.
- [PR #156 remaining closure gates R0.1](RINOVYX-PR156-REMAINING-CLOSURE-GATES-001-R0.1.md) — refines the runtime-role grant finding against the staging runbook and ranks the remaining reverse-order race, lookup/touch, refresh contention and live-role verification gates; read-only, not merge approval.

Audit outcomes do not grant merge, migration, provisioning, deployment, release, or financial-operation authority. See each report for its exact scope and conditions.

- [Financial RLS and DML grant reconciliation R0.1](RINOVYX-FINANCIAL-RLS-AND-DML-GRANT-RECONCILIATION-001-R0.1.md) — reconciles all inspected financial API DML with migrations 030–037 and tenant RLS policies; proposes API-role minimums and catalog/negative-test gates; draft, read-only, not Founder-approved.

- [Runtime database role verification protocol R0.1](RINOVYX-RUNTIME-DATABASE-ROLE-VERIFICATION-PROTOCOL-001-R0.1.md) — read-only catalog and exact-Runtime positive/negative test protocol covering financial tables, security audit persistence, tenant membership/RLS, function privileges and role escalation; draft, not Founder-approved.

- [Runtime database consumer and role matrix R0.2](RINOVYX-RUNTIME-DATABASE-CONSUMER-AND-ROLE-MATRIX-001-R0.1.md) — expands Runtime source inventory to tenant bootstrap/membership, workspace directory, audit, OIDC sessions, rate limiting, identity/revocation, invitation and recovery dependencies; reconciles existing PostgreSQL test-role coverage against exact deployed Runtime proof gaps; read-only draft, not Founder-approved.

- [Security-definer and outbox caller audit R0.1](RINOVYX-SECURITY-DEFINER-AND-OUTBOX-CALLER-AUDIT-001-R0.1.md) — reviews privileged PostgreSQL functions, missing proven invitation-lookup EXECUTE grant, conditional revocation-function grants, absent in-repository outbox consumer evidence, tenant bootstrap and audit boundaries; read-only source audit, HOLD, not Founder-approved.

- [Invitation acceptance caller and test gap R0.1](RINOVYX-INVITATION-ACCEPTANCE-CALLER-AND-TEST-GAP-001-R0.1.md) — confirms the invitation transaction helper has no reference in the inspected application wiring, the restricted PostgreSQL test role lacks the lookup-function EXECUTE grant, and no acceptance-flow integration test is present; read-only source audit, HOLD, not Founder-approved.
