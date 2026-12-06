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
- [PostgreSQL financial test traceability R0.2](RINOVYX-POSTGRES-FINANCIAL-TEST-TRACEABILITY-001-R0.2.md) — traces financial routes and transaction boundaries to exact failure-injection points, concurrency scenarios and expected atomicity assertions; draft, read-only, not Founder-approved.
- [External identity session revocation audit 038 R0.1](RINOVYX-EXTERNAL-IDENTITY-SESSION-REVOCATION-AUDIT-038-R0.1.md) — independent audit of exact commit `6c317d6a4ff815a030718caac1d457bf6e6826b8`; pass with operational preconditions. The remediation branch is separate and unmerged.
- [External identity session revocation audit 038 R0.2](RINOVYX-EXTERNAL-IDENTITY-SESSION-REVOCATION-AUDIT-038-R0.2.md) — current-head independent audit of commit `da85ba7ae02310d40dbdab4ed6642e7f222a5961`; pass with operational preconditions. Confirms Runtime cannot directly execute the internal user-lock helper; Push and PR CI both passed 9/9. PR #156 remains Draft/Open/Unmerged.

Audit outcomes do not grant merge, migration, provisioning, deployment, release, or financial-operation authority. See each report for its exact scope and conditions.
