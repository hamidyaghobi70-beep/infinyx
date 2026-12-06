# RINOVYX — Documentation and Project Status Baseline

- Document ID: RINOVYX-BASELINE-001
- Revision: R0.1
- Snapshot date: 2026-12-06
- Status: DOCUMENTATION BASELINE — READ-ONLY; NOT A RELEASE APPROVAL
- Documentation branch: `docs/rinovyx-documentation-reorganization`
- Main baseline: `c665efefdbc257b045d39fd8e5a808db700a52c8`
- Code/readiness evidence baseline: `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`
- Related central register: [DOCUMENT-REGISTER.md](../DOCUMENT-REGISTER.md)
- Related consolidated audit: [RINOVYX-RELEASE-READINESS-AND-OPEN-FINDINGS-R0.1.md](RINOVYX-RELEASE-READINESS-AND-OPEN-FINDINGS-R0.1.md)

## 1. Purpose and scope

This document establishes one readable reference point for the RINOVYX documentation set as of the snapshot date. It summarizes what is documented, what is approved, what has been implemented or tested according to repository evidence, and what remains open.

The review is limited to RINOVYX-related documentation and repository evidence identified during the current branch reconciliation. It is not a full audit of every INFINYX branch, commit, source file, or historical artifact.

No source code, database migration, CI workflow, runtime configuration, or deployed environment was changed by this documentation-baseline action.

## 2. Documentation inventory and branch reconciliation

- The central register contains 33 document entries at this snapshot.
- The documentation branch was compared with 13 other identified RINOVYX-named branches.
- The initial 20 RINOVYX-named documents were imported from the PR #155 merge snapshot without changing their original contents at import time.
- Additional records were selectively imported from identified source branches or created as read-only audit/design records.
- Duplicate copies of the same source document were not imported repeatedly.
- Superseded settlement policy R0.1 and the stale initial brand asset register are retained under `99-archive/` and explicitly marked historical.
- The central register records source provenance and approval/readiness status where known.
- Every path listed in the central register was individually fetched from this documentation branch during the reconciliation check.

Registration does not convert an imported or draft document into an approved policy, technical implementation, or release authority.

## 3. Current product and commercial direction

Documented direction:
- RINOVYX is the official brand name; the official slogan is «آینده همینجاست» / “The Future Is Here”.
- The initial product is a revenue-first AI-assisted sales-growth workflow for small online stores, Instagram sellers and home businesses.
- The intended commercial model is performance-based commission rather than subscription-first.
- The proposed 5% pilot rate is not a final universal tariff and remains subject to merchant contract, legal, tax and accounting review.
- The initial release is intentionally limited; a full marketplace and autonomous external messaging are out of MVP scope.
- Zero-budget development is the current operating constraint. Paid infrastructure, provider activation and advertising spend remain unapproved.

The current forward-planning document is Revenue-First MVP Roadmap R0.2, which remains a draft pending Founder review.

## 4. Approval, implementation and evidence distinctions

The repository documentation uses these separate meanings:

- **Founder-approved document:** the Founder approved the document or decision stated; this does not automatically authorize implementation, procurement, deployment or financial execution.
- **Draft / under review:** proposed content only; not an implementation authority.
- **Imported — status unverified:** source material preserved, but its technical or approval status has not been independently re-established.
- **Read-only audit:** findings based on repository evidence; no remediation is implied.
- **Implemented:** code exists in a repository revision. This alone does not prove that it is deployed or operational.
- **Tested:** the named test or CI evidence passed for the exact stated commit. It does not prove production readiness.
- **Provisioned / deployed:** requires separate operational evidence; it must not be inferred from a merged PR or a runbook.

## 5. Known implementation and operational state

- PR #155 merged the Private Staging Runtime code and runbook; the recorded CI and Browser E2E checks passed for the stated revisions.
- No actual private staging environment was provisioned or deployed by the documented work.
- No managed database, hosting service, persistent volume, OIDC realm/client, external secrets, DNS/SSL activation or production service should be assumed to exist based on PR #155.
- The Private Staging R0.5 document is Founder-approved as a document; implementation and provisioning remain unauthorized.
- PR #143 was recorded as Open, Draft and Unmerged at the last documented review point. A fresh exact-head review and separate Founder merge decision remain required. This baseline does not assert a newer PR status.
- The documentation branch is separate from `main`; it is not merged. Its commits must not be interpreted as a code release.

## 6. Open technical and operational findings

The consolidated read-only release-readiness audit identifies these unresolved items:

1. **Critical — identity lifecycle and session invalidation:** prove that lifecycle changes invalidate prior sessions across reactivation and concurrent login/revocation races; complete remediation and race tests.
2. **High — runtime database least privilege:** establish and test exact grants for the application runtime and any worker roles; conditional grants and CI role-creation order require correction/verification.
3. **High — financial policy/code reconciliation:** align disputed versus undisputed balances, suspension boundaries and manual enforcement behavior with the approved merchant policy and contracts.
4. **High — destructive migration rollback:** Migration 030 down path drops financial tables including the ledger; do not use destructive rollback against valuable data. Require an approved recovery/forward-fix strategy.
5. **Medium — commission rate-rule immutability:** add and test database-level protection against unauthorized updates/deletes.
6. **Medium — ledger TRUNCATE protection:** verify and enforce append-only protection against TRUNCATE as well as row updates/deletes.
7. **Medium — tenant-isolation evidence:** expand cross-tenant negative tests and execute them using the actual restricted runtime role.
8. **Operational — staging readiness:** OIDC, TLS, secrets, volume, backup/restore, monitoring, incident response, migration rehearsal and operational acceptance remain unproven or unprovisioned.
9. **Governance — release candidate:** independent review against the exact current PR #143 head and separate Founder decision remain outstanding.
10. **Commercial/legal — commission terms:** finalize merchant contract language, attribution window, refunds, disputes, tax and accounting treatment before any real commission operation.

These are recorded findings, not statements that remediation has been implemented.

## 7. Release and execution hold

Until separately authorized and evidenced:
- No paid procurement or hosting activation.
- No staging provisioning or deployment.
- No persistent-environment migration.
- No PR #143 merge.
- No production release or customer-data onboarding.
- No Provider or autonomous Agent activation.
- No customer-facing external messaging without required seller authorization.
- No collection, custody, transfer, deduction or payout of real funds.

## 8. Next work sequence (documentation and readiness only)

1. Resolve identity/session invalidation design and implementation evidence.
2. Verify the least-privilege database role matrix and test plan.
3. Close the financial policy-to-code discrepancies.
4. Complete exact-SHA independent review for the release candidate.
5. Refresh the staging readiness matrix only when new evidence exists.
6. Obtain explicit Founder decisions at the gates requiring approval.

Do not repeat completed documentation-import work unless a new source branch, document revision or discrepancy is found.

## 9. Final status statement

As of 2026-12-06, the identified RINOVYX documentation set is organized and its registered paths are verified on the documentation branch. The product direction, known approvals, implementation evidence and open findings are recorded in one place.

This is a clean documentation baseline, not a declaration that the product is fully implemented, secure, legally approved, deployed, or ready for release.
