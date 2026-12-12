# RINOVYX Repository Hygiene and Integration Status

**Date:** 2026-12-12  
**Repository:** `hamidyaghobi70-beep/infinyx`  
**Status:** Read-only audit plus documentation-only remediation proposal  
**Target:** RINOVYX V0.1 private 10-store pilot

## 1. Executive findings

The repository contains 259 branch references, of which 68 have RINOVYX in the branch name. The volume is not itself proof that code is wrong, but it creates substantial risk of duplicate work, stale branches, migration collisions and accidental integration of superseded policy.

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
| #196 — bounded agent governance and AI cost primitives | `feat/rinovyx-automatic-suspension` | Draft; exact-head CI passed. Adds a deny-by-default capability catalogue and exact cost/reservation domain primitives. Reservations are not durable multi-instance accounting; the disabled model port remains the default. |
| #197 — 30-day referral attribution | `feat/rinovyx-automatic-suspension` | Draft; exact-head CI passed. Adds attribution and buyer identity foundations, but public buyer onboarding and secure referral-token intake are incomplete. |

These PRs are not based on the current pilot integration branch. Their base contains the old automatic-suspension worker and migrations 040/041. The current V0.1 finance policy requires independent manual finance review and does not authorize automatic suspension. Reconcile that policy and remove/supersede the old worker path before integrating this lineage.

PR #197 also introduces migrations 042 and 043, while the current pilot line already uses those migration numbers for commission-suspension outbox guards. These are incompatible migration histories, not a simple filename cleanup. Do not combine the branches or execute either migration chain until the complete migration graph and authoritative applied ledgers are reconciled.

## 3. AI and agent readiness

The current first-release priority is the Smart Marketing Agent, with seller-reviewed assistance. The local marketing planner and draft generation must remain deterministic and provider-free by default.

PR #196 is useful as a governance foundation because it explicitly denies autonomous messaging, campaign publishing, price/commission changes, refunds, payouts, settlement finalization and dispute resolution. However:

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
- Paid subscription offers and payment adapters remain draft/non-purchasable for the commission-first V0.1 pilot.
- The pilot cohort allowlist is not active; first-ten store IDs must be verified and approved before granting the 20-product pilot capacity.
- Render services and prior preview deployments are not evidence that the current branch has been deployed or that production readiness gates have passed.

## 5. Repository cleanup policy

The 259 branch references must not be bulk-deleted. Branches may contain unique commits, be the base of another open PR, or preserve important audit evidence.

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
4. Reconcile PR #196 onto the selected pilot baseline and prove the V0.1 no-automatic-suspension policy is enforced in source, migrations, routes and workers.
5. Rebuild PR #197 on the reconciled baseline with globally unique, correctly ordered migration IDs; add buyer onboarding/token-intake and PostgreSQL integration coverage before considering commission eligibility.
6. Complete private media, payment evidence, privacy and backup/restore gates before enabling those capabilities.
7. Run exact-head CI, PostgreSQL RLS, OIDC and browser E2E on the final candidate SHA.
8. Obtain the required independent review and separate Founder approval before merge, migration, provider activation, deployment or pilot launch.

## 7. Safety and scope of this change

This PR changes documentation only: the root README and this repository status document. It does not change application code, migrations, workflow configuration, secrets, Render settings, database state, customer data, payment behavior or external provider connections.

No branch was deleted. No open PR was closed, retargeted or merged. No migration, deployment, paid test or provider activation was performed. This PR itself is not a release approval.
