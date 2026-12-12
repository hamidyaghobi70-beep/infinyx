# RINOVYX Repository Hygiene and Integration Status

**Date:** 2026-12-12  
**Repository:** `hamidyaghobi70-beep/infinyx`  
**Status:** Read-only audit plus documentation-only remediation proposal  
**Target:** RINOVYX V0.1 private 10-store pilot

## 1. Executive findings

The repository contains 262 branch references, of which 71 have RINOVYX in the branch name. The volume is not itself proof that code is wrong, but it creates substantial risk of duplicate work, stale branches, migration collisions and accidental integration of superseded policy.

The default `main` branch is not the current RINOVYX pilot integration line. The current pilot baseline identified during this audit is `feature/rinovyx-private-demo-panel-v0-1` at `88fa12b827bf65abb8c3221f8058746a34bd361f`, which includes the merged private-demo improvements from PR #187. The pilot line and `main` have materially diverged; do not merge the entire pilot line into `main` as one unreviewed change.

The README on the pilot baseline described an early, no-persistence starter runtime and was materially stale relative to the actual source tree. This branch replaces that description with the current product scope, technology, test commands, AI limits and release boundaries.

## 2. Current PR dependency map

### Pilot-capacity and migration-validation line

| PR | Base / dependency | Current finding |
|---|---|---|
| #189 — V1.0 pilot product capacity | `feature/rinovyx-private-demo-panel-v0-1` | Draft; 20 active products are granted only to an allowlisted first-ten cohort. `RINOVYX_PILOT_STORE_IDS` remains unset, so the higher pilot cap is not active. |
| #194 — migration validation | PR #189 head | Draft; exact-head CI passed 9/9. The checker permits only the specifically pinned duplicate 030 prefix pair. |
| #195 — historical migration ledger rerun | PR #194 head | Draft; exact-head CI failed 1 of 10 jobs. The historical 36-migration upgrade fails closed because pending `030_rinovyx_lead_conversion_tracking` sorts before already-applied `031_rinovyx_settlement_idempotency_guards`. Fresh-install validation passed, but historical upgrade compatibility is not resolved. |
| #191 — migration integration manifest | pilot baseline | Draft documentation; useful inventory, but it does not prove any database has applied the listed migrations. |

**Required treatment:** preserve the migration order guard. Do not rename applied migration history, disable the guard, or run migrations against a persistent database to make CI green. Resolve the historical lineage with an explicit, forward-only compatibility plan and disposable PostgreSQL evidence first.

### AI governance and referral attribution line

| PR | Base | Current finding |
|---|---|---|
| #196 — bounded agent governance and AI cost primitives | `feat/rinovyx-automatic-suspension` | Closed as superseded after file-level comparison: all 10 changed paths are present in pilot-aligned PR #199. The original branch and commits are preserved. |
| #197 — 30-day referral attribution | `feat/rinovyx-automatic-suspension` | Draft; exact-head CI passed. Adds attribution and buyer identity foundations, but public buyer onboarding and secure referral-token intake are incomplete. |

These PRs are not based on the current pilot integration branch. Their base contains the old automatic-suspension worker and migrations 040/041. The approved operating model is fully automated and has no internal human operators. Seller payment evidence, bank-evidence verification, daily settlement and the 24-hour selling suspension must be automated, auditable and fail-closed; no manual finance staff or manual receipt approval is part of the operating model. The old worker path must be reconciled against these exact rules before integrating this lineage.

PR #197 also introduces migrations 042 and 043, while the current pilot line already uses those migration numbers for commission-suspension outbox guards. These are incompatible migration histories, not a simple filename cleanup. Do not combine the branches or execute either migration chain until the complete migration graph and authoritative applied ledgers are reconciled.

## 3. AI and agent readiness

The current first-release priority is the Smart Marketing Agent, with seller-reviewed assistance. The local marketing planner and draft generation must remain deterministic and provider-free by default.

PR #199 now carries the pilot-aligned governance foundation (ported from PR #196) and explicitly denies autonomous messaging, campaign publishing, price/commission changes, refunds, payouts, settlement finalization and dispute resolution. However:

- the capability catalogue and reservation state machine are source-level primitives, not a production multi-agent runtime;
- AI usage reservations are not yet transactionally durable across multiple application instances;
- provider/model/price evidence and ambiguous outcomes still need durable persistence and reconciliation before any external model dispatch;
- no external AI provider is enabled by this PR;
- the current user-approved first-release scope does not require activating all seven agents at once.

**Next AI work:** keep the Smart Marketing Agent draft-only and deterministic; define its exact inputs, outputs, human approval points and measurable acquisition metrics; then complete durable tenant-scoped AI budget reservation/reconciliation and privacy controls before any provider connection. Do not activate a paid model, send customer messages, publish ads or transfer customer data as part of this repository cleanup.

## 4. Other release blockers visible in the current PR set

- Private product media and buyer receipt uploads require a durable private volume, verified ClamAV scanning, a non-bypassable scanner/verifier database boundary, image normalization, quotas, retention/deletion and backup/restore tests.
- Buyer payment receipt submission, seller assertion and independent bank-evidence verification are distinct events. The immutable bank transaction `received_at` must be authoritative before a 24-hour settlement due time can be computed.
- Checkout and buyer onboarding are not complete; buyer/seller privacy and address handoff must be resolved before physical checkout.
- Paid subscription offers and ZarinPal subscription-provider PRs #179 and #180 have been closed as deferred; their branches are preserved for a later subscription phase. No subscription billing is active in the commission-first V0.1 pilot.
- The pilot cohort allowlist is not active; first-ten store IDs must be verified and approved before granting the 20-product pilot capacity.
- Render services and prior preview deployments are not evidence that the current branch has been deployed or that production readiness gates have passed.

## 5. Repository cleanup policy

The 262 branch references must not be bulk-deleted. Branches may contain unique commits, be the base of another open PR, or preserve important audit evidence.

Use this sequence for any future cleanup:

1. Export a branch-to-PR dependency inventory.
2. Identify merged branches, closed-PR heads, orphaned branches and branches with unique commits separately.
3. Verify each branch is not the base of an open PR and that its unique commits are preserved elsewhere.
4. Close superseded PRs only after their replacement is identified and the dependency is confirmed.
5. Delete only confirmed redundant branches, in small reviewed batches.
6. Keep audit, release-evidence and migration-lineage branches until their records are incorporated into the canonical documentation.

Do not force-push, rewrite migration history, retarget stacked PRs blindly, or delete branches solely because they are old.

## 6. Recommended integration sequence

1. Keep `feature/rinovyx-private-demo-panel-v0-1` as the current pilot integration baseline until a verified successor is selected.
2. Review PR #189 against the Founder-approved first-ten cohort and product-capacity policy.
3. Resolve PR #195's historical migration-order failure without bypassing node-pg-migrate's order guard.
4. Reconcile the agent-governance work onto the selected pilot baseline and verify that settlement evidence, 24-hour suspension and all finance transitions follow the fully automated, evidence-backed operating model.
5. Rebuild PR #197 on the reconciled baseline with globally unique, correctly ordered migration IDs; add buyer onboarding/token-intake and PostgreSQL integration coverage before considering commission eligibility.
6. Complete private media, payment evidence, privacy and backup/restore gates before enabling those capabilities.
7. Run exact-head CI, PostgreSQL RLS, OIDC and browser E2E on the final candidate SHA.
8. Obtain the required independent review and separate Founder approval before merge, migration, provider activation, deployment or pilot launch.

## 7. Safety and scope of this change

This PR changes documentation only: the root README and this repository status document. It does not change application code, migrations, workflow configuration, secrets, Render settings, database state, customer data, payment behavior or external provider connections.

No branch was deleted. PR #196 was closed as superseded by PR #199 after confirming all 10 changed paths were ported; its source branch was preserved. PR #198 was retargeted as a documentation-only stack on PR #199. No PR was merged. No migration, deployment, paid test or provider activation was performed. This PR itself is not a release approval.


## 8. Exact-head re-audit — 2026-12-12

This section supersedes the older branch/PR counts in Sections 1 and 5.

### Repository snapshot

- Branch references: **262**.
- Branch names containing `rinovyx`: **71**.
- Open pull requests: **137** (100 on page 1, 37 on page 2; page 3 empty).
- Prefix distribution: `docs/` 91, `fix/` 54, `feat/` 37, `feature/` 26, `integration/` 8, `chore/` 7, `test/` 7; remaining prefixes account for 32 branches.
- The 71 RINOVYX-named branches span multiple competing product, migration, AI, payment, Android, media and documentation lines. Branch count alone does not prove redundancy.

### Default branch health

- Default branch: `main`.
- Observed main head: `a7b3bd3ae47eafbcb59860211ad06515090e1f00`, last commit dated 2026-12-08.
- The main branch API reports `protected: true`, but `protection.enabled: false`, no required status checks and no enforcement. This is not effective branch protection.
- Comparing `main` with the pilot foundation `feature/rinovyx-private-demo-panel-v0-1` reports **diverged**, with the pilot side 2,319 commits ahead and 14 commits behind. Do not attempt a bulk merge or force-update either ref.

### Canonical working line selected for the next RINOVYX batch

- Preserved pilot foundation: `feature/rinovyx-private-demo-panel-v0-1` at `88fa12b827bf65abb8c3221f8058746a34bd361f`.
- Active working integration successor: `integration/rinovyx-agent-governance-pilot-20261212` at `a677ded731b3b6b5eb426861262f08e32f3b445e`.
- PR #199 is based directly on the preserved pilot foundation and is **10 commits ahead, 0 behind**. Its exact-head CI run completed 9/9 jobs successfully, including PostgreSQL RLS integration, OIDC/PostgreSQL BFF interoperability, dependency security audit and Node 22/24 verification across Ubuntu, Windows and macOS.
- PR #198 contains documentation only (README plus this repository status document). Its head is 2 commits ahead and 10 behind the active working integration successor; its changed-file comparison contains only those two documentation files and no application or migration changes. It is therefore safe to stack its documentation review on PR #199.
- PR #200 is a separate README-only proposal against `main`; it is not a code integration path.

### Disposition and cleanup controls

1. Treat `integration/rinovyx-agent-governance-pilot-20261212` as the single working integration target for the next RINOVYX code batch. Keep the pilot foundation frozen as its parent baseline.
2. Stack documentation PR #198 on PR #199; do not merge either automatically.
3. Keep PR #200 as a separate main-branch landing-page proposal. It does not authorize moving the RINOVYX code line into `main`.
4. Freeze new parallel RINOVYX branches. New RINOVYX work must branch from the selected working integration line and target it with a Draft PR.
5. Do not bulk-close 140 open PRs or delete 262 branches. The current inventory includes stacked dependencies and audit/migration evidence. A safe cleanup requires mapping every branch to open PR head/base relationships and preserving unique commits before any deletion.
6. Prioritize the 29 open RINOVYX PRs separately from the older Core Engine/Stage 4 backlog. Resolve or explicitly supersede them in dependency order; do not merge stale branches solely to reduce counts.
7. No branch protection, repository settings, branch refs, source code, migrations, database, secrets, Render services or external integrations were changed by this re-audit.

### Next controlled cleanup batch

- Retarget PR #198 to the active working integration successor (PR #199 head), because its diff is documentation-only and does not overlap PR #199's ten source/test/documentation files.
- Update both README proposals to identify the same working integration line and explicitly label `main` as legacy/diverged.
- After those documentation changes, audit all 32 open RINOVYX PRs by dependency, migration identity and exact-head CI; close only those proven to be duplicate or superseded, and only after their replacement is recorded.
- Keep all branch deletion and main-branch protection changes as separate, reviewed operations. No force-push or history rewrite is permitted.


### Out-of-scope PR disposition — 2026-12-12

- PR #196 was closed as superseded by PR #199 after verifying all 10 changed paths were ported; its branch remains.
- PRs #179 and #180 were closed as deferred because subscription billing and the ZarinPal subscription-provider path are outside V0.1; both branches and their unique files remain preserved.
- These closures reduce the open PR backlog from 140 to 137 and the open RINOVYX PR set from 32 to 29. No branch was deleted and no code was merged.
