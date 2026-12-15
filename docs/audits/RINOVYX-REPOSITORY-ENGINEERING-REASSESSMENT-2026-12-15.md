# Repository engineering reassessment — 2026-12-15

**Type:** exact-snapshot engineering reassessment  
**Repository:** `hamidyaghobi70-beep/infinyx`  
**Reviewed development branch:** `feat/rinovyx-marketing-intelligence-20261215`  
**Reviewed base SHA:** `4beb19c7cea3a5ebeb3e924f558b5e847fb19049`  
**Related active PR:** #271 (head branch to `feat/rinovyx-marketing-llm-quality-20261214`)  
**Disposition:** targeted repository hygiene fixes proposed; not a production security certification.

## 1. Scope and limits

This reassessment inspected repository metadata, the exact development-branch tree, README and package configuration, TypeScript/Vitest settings, runtime configuration, API composition, CI and browser workflow definitions, existing audit/hygiene records, and the active PR/branch model.

The reviewed tree contained 646 Git tree entries: 593 files, including 148 source files, 165 test files, 94 migration files, 154 documentation files, and 7 workflow files.

No production database, credentials, customer data, or deployed environment was accessed. The audit did not execute application tests or migrations locally. A local Git clone could not be obtained in this execution environment, so all source inspection was performed through the connected GitHub repository interface. The CI workflows on the active development branch must provide execution evidence for the proposed changes.

## 2. Confirmed findings

### R-01 — Local startup instructions did not work as documented

**Severity:** P1 for developer onboarding; confirmed from source.

Evidence:
- `src/server.ts` calls `loadConfig()` before starting the server.
- `src/core/config.ts` requires `AUDIT_DB_PATH` and validates that it is an absolute path.
- The old `.env.example` did not define `AUDIT_DB_PATH`.
- The old `npm start` command was `node dist/server.js`; the project has no `dotenv` dependency and the server entrypoint did not load `.env`.
- The README instructed developers to copy `.env.example` to `.env` and then run `npm start`.

Consequently, a developer following the documented setup would not have supplied the required audit path, and the `.env` file would not have been loaded by the start command.

**Remediation in this branch:**
- Add an explicit absolute `AUDIT_DB_PATH` to `.env.example`.
- Use Node.js built-in `--env-file-if-exists=.env` in the start script.
- Update the CI runtime smoke test to launch from a generated `.env` file, so this contract is tested rather than merely documented.
- Rewrite the local setup instructions to state the absolute-path requirement and Windows adjustment.

### R-02 — CI branch filters were manually enumerated and inconsistent

**Severity:** P1 for verification coverage; confirmed from workflow source.

The CI and browser E2E workflows maintained long lists of individual branch names. The CI pull-request list contained a duplicate integration target, and new branches or new PR base branches could silently fall outside the filters. The active branch model already uses multiple feature, fix, integration and release prefixes.

**Remediation in this branch:**
- Replace the brittle individual-name allowlists with stable branch-family patterns.
- Include `main` in push and pull-request verification.
- Apply consistent code-bearing branch-family coverage to CI and browser E2E.
- Preserve the existing jobs, test commands, permissions and concurrency behavior.

### R-03 — Root README described an obsolete starter snapshot

**Severity:** P2; confirmed from source.

The previous README described a no-persistence initial runtime with no business operations and a limited Private Alpha starter scope. That description no longer matched the reviewed branch, which contains PostgreSQL migrations, tenant-authenticated API composition, seller/storefront modules, agent governance, and extensive tests.

**Remediation in this branch:** rewrite the README to distinguish the INFINYX repository/core foundation from the RINOVYX seller product, describe the actual stack and source layout, and state the current non-production release boundary without claiming that every module is enabled or complete.

### R-04 — Documentation had no single index on the reviewed branch

**Severity:** P3; confirmed from the reviewed tree.

The reviewed branch contained 154 documentation files but no `docs/README.md`. This made it harder to find authoritative architecture, security, operational and release documents.

**Remediation in this branch:** add a concise documentation index and maintenance rules that discourage duplicate design documents and require exact-SHA evidence.

### R-05 — Default branch and active product line are intentionally different

**Severity:** P1 integration risk; confirmed from repository metadata and existing branch-model documentation.

At the reviewed snapshot, `main` had 14 tree entries, while the active development branch had 646. The active RINOVYX work was being developed on a feature branch and PR #271 targeted another feature branch rather than `main`. Existing repository documentation describes `main` as a preserved historical foundation, not the active RINOVYX integration line.

This is not a reason to merge thousands of commits into `main` blindly. The comparison reported a highly divergent history (3,924 commits ahead and 14 behind). Wholesale integration would be unsafe without an explicit branch-lineage and migration-history reconciliation.

**Treatment:** documented, not auto-merged. Select and publish one canonical integration/release branch through a deliberate integration plan.

### R-06 — Branch inventory and issue backlog are large

**Severity:** P2 maintainability/governance risk.

The exact inventory recorded 348 branches, 187 open PRs, and 11 open issues excluding PRs. 161 branch refs were not the head of an open PR; these are unassociated, not automatically stale. See [the branch and PR lifecycle inventory](../operations/BRANCH-AND-PR-LIFECYCLE.md).

Old branches may be bases of open PRs or preserve unique migration, policy or audit history. Bulk deletion would be unsafe.

**Treatment:** no branches or issues were deleted or closed. A safe cleanup requires a branch-to-PR dependency inventory, unique-commit comparison, and small verified deletion batches.

### R-07 — Default-branch ruleset lacks required status checks

**Severity:** P1 release-control gap; confirmed from the active repository ruleset.

The active ruleset targets the default branch and requires pull requests, signed commits, linear history, and prevents deletion/non-fast-forward updates. However, it specifies zero required approving reviews and no required status-check rule. Several roles/integrations are listed as bypass actors.

No approval requirement was added in this remediation, consistent with the project's preference not to make a human review a blocker. Required CI checks should be configured separately once their exact check names and the canonical integration branch are settled. The available repository connection exposed ruleset reads but not ruleset updates, so this setting was not changed here.

## 3. Positive engineering evidence

- TypeScript strict mode is enabled, including `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`.
- The test tree is substantial: 165 test files in the reviewed snapshot.
- CI includes a Node 22/24 matrix, PostgreSQL RLS integration, historical migration upgrade, dependency security audit, and Keycloak/BFF interoperability.
- The codebase uses explicit tenant/security boundaries and separate persistence and runtime composition modules.
- Production-readiness documentation explicitly states that the system is not production-ready and lists operational gates.

These are positive engineering foundations, not proof that every test passes or every route is production-safe.

## 4. Changes made in this remediation branch

1. Fixed the local `.env` startup contract by supplying the required audit path and using Node's built-in env-file loading.
2. Changed the CI smoke test to validate actual `.env` loading.
3. Replaced individual branch-name filters with consistent branch-family patterns in CI and browser E2E.
4. Replaced the obsolete root README with a truthful project and release-status description.
5. Added `docs/README.md` as a documentation entry point.
6. Added this exact-snapshot reassessment.
7. Upgraded checkout v6, setup-node v7, and upload-artifact v6 to Node 24 runtimes and pinned each to immutable commit SHAs. The observed GitHub-hosted runner was 2.338.2, above checkout v6's 2.329.0 minimum.
8. Added `SECURITY.md` and `CONTRIBUTING.md` without inventing a license or assigning unverified code ownership.
9. Added an evidence-focused pull request template and linked the governance documents from the README and documentation index.

No business logic, financial calculation, database migration, customer-data path, payment behavior, provider activation, production secret, deployment configuration, or existing branch was changed.

## 5. Additional runtime defects found during validation

The first PR validation exposed several defects on its target development branch, not in the repository-hygiene diff itself:

1. Migration 098 contained a malformed API-key validation predicate and a duplicated trailing SQL fragment. The malformed predicate caused PostgreSQL syntax errors in the historical migration upgrade, RLS integration setup, and Keycloak/BFF integration setup. The final corrected predicate is in commit `3feaf18b6bba192c525a186f8584364cae49175c`, preserving the stricter label, scope, expiry and rotation checks. The earlier `c64f23faa39888af44e917bf69258684c19ce6cd` commit is an intermediate repair and is superseded.
2. The private buyer-contact PostgreSQL integration tests created tenants after migration 097 began seeding agentic quota policy rows, but their cleanup did not remove the dependent quota usage/policy rows first. Five tests consequently failed during fixture cleanup. Cleanup now removes the tenant's quota usage and policy rows before deleting the tenant in commit `098a2db415ac85bce8a19e9785ae8158cfc28a93`.
3. Added explicit migration-SQL assertions in commit `6104e1d2e095ab8545b9df307f76c94b677618e7`; corrected the assertion file's syntax in commit `ee6f2c82f351ff51d142f3a023117118f1e43a93`, then removed a duplicated trailing test fragment in commit `5e68187cacb73ec41a1554ddc930366373e0bc89` after CI caught the remaining parse error.
6. CI logs showed that the pinned v4 actions still declared Node 20. All 24 first-party action references across the seven workflows now use Node 24-native checkout v6, setup-node v7, and upload-artifact v6 with immutable SHA pins. The observed runner version was 2.338.2, above the documented checkout v6 minimum of 2.329.0.

5. The same quota fixture cleanup is also included in this repository-hygiene branch in commit `08f43808cbdf57b7f88facc3050b7c9d7197f110`, so its push-only PostgreSQL RLS workflow does not depend on the target branch to supply the fix.

4. The companion API's custom rate-limit key used raw `request.ip` as its fallback. `express-rate-limit` v8 warned that this can allow IPv6 address rotation to evade limits. The fallback now uses `ipKeyGenerator`, while authenticated users retain a namespaced account-ID key, in commit `a92d876920bc9df60ed826cbaf12e24974788d8a`. An IPv6 subnet-normalization regression test was added in commit `b3a9807ddf7f562293215c749066c9f67e73d8f8`.

At target head `3feaf18b6bba192c525a186f8584364cae49175c`, PostgreSQL historical migration upgrade and RLS integration passed; the unit/security suites caught the malformed added test assertion. The test file was trimmed to its complete 57-line suite at `5e68187cacb73ec41a1554ddc930366373e0bc89`. IPv6 rate-limit normalization and its regression test were then added; the latest target head is `b3a9807ddf7f562293215c749066c9f67e73d8f8`. Fresh CI, Keycloak/BFF and browser checks remain pending on that exact head. These fixes are not considered validated until the full suite passes on that exact updated commit.

## 6. Remaining risks outside this PR

These items remain open and must not be interpreted as fixed by the repository-hygiene changes above.

### P1 — Branch protection and required checks

The active default-branch ruleset requires pull requests, signed commits and linear history, and prevents deletion/non-fast-forward updates. It does not currently require named CI status checks, and it requires zero approving reviews. The active development branch is not protected by a matching ruleset.

No mandatory human approval gate was added. Required CI checks should still be configured for the canonical integration branch once the exact job names and branch target are settled. The available GitHub connection did not expose a ruleset-write operation, so this could not be changed here.

### P1 — Branch and PR lifecycle remains unresolved

At least 300 branch references and 197 open issues were visible during this review. The branch list contains active feature work, integration bases, historical audit records and potentially unique migration history. No branch or issue was deleted or closed. A dependency inventory and exact-commit comparison are required before any archival or deletion.

### P2 — Financial acceptance edge cases remain incomplete

The earlier repository audit identified missing PostgreSQL-backed cases for mixed-category commission assessment, every approved category rate, non-zero discounts and gross-before-discount basis when introduced, idempotency-digest mismatch, concurrent stock changes, and transaction rollback. This PR changes no financial business logic or acceptance tests; those cases remain separate engineering work.

### P2 — Lint and coverage gates remain absent

The package exposes typecheck, build, unit/API, process and migration checks, but no repository lint command or coverage threshold. A reliable coverage baseline and a chosen lint toolchain are needed before introducing gates. No arbitrary percentage threshold was added.

### P2 — Legal and ownership metadata remains incomplete

`SECURITY.md` and `CONTRIBUTING.md` are now present. A `LICENSE` was not invented because the owner must make the legal licensing decision. A `CODEOWNERS` file was not added because path ownership has not been confirmed.

### P1 — Full application security audit is not complete

This reassessment is not a route-by-route or database security certification. A separate exact-head audit is still required for authentication/authorization and tenant scoping on every route; PostgreSQL RLS and SECURITY DEFINER grants; financial invariants and migration rollback; private object storage; agent/provider authority; logging, secrets, rate limits and trusted-proxy assumptions; and backup/restore and operational recovery.

### P1 — Do not merge the full product history into `main` blindly

The current development line and `main` are highly divergent (3,924 commits ahead and 14 behind at the reviewed comparison). Existing branch-model documentation treats `main` as a preserved historical foundation. This PR targets the active feature line only. Selecting a canonical integration/release branch and reconciling migration history remains a separate decision.

## 6. Verification still required

- Run the exact branch's CI workflow, including typecheck, build, unit/API tests, process tests, migration checks, PostgreSQL integration, historical migration upgrade, dependency audit, and Keycloak/BFF interoperability.
- Run the browser E2E workflow on the exact PR head.
- Confirm the smoke test successfully starts the app using only the generated `.env` file.
- Review the new README links against the exact branch tree.
- Reconcile the canonical integration branch and migration lineage before any attempt to merge the full RINOVYX product line into `main`.
- Configure required status checks on the canonical protected branch when exact check names and the branch target are confirmed.

**Final status:** this branch contains targeted repository-level fixes. It does not claim that the entire application has been fully audited, all product defects have been fixed, or production readiness has been achieved.
