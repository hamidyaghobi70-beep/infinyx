# RINOVYX Project Control Center

**Document ID:** RINOVYX-GOV-CTRL-001  
**Status:** Project navigation and governance baseline — documentation proposal in PR #425  
**Snapshot:** 2027-01-01  
**Repository:** `hamidyaghobi70-beep/infinyx`  
**Default branch baseline inspected:** `main` at `63b89f271712f54850e4ce90882323323b33a92e`

> **START HERE.** Before starting, continuing, merging, archiving or deleting any RINOVYX work, read this Control Center and refresh the relevant GitHub state. This index is the navigation authority; it does not replace domain contracts or source-code evidence.

## 1. Why this exists

RINOVYX has accumulated many product, architecture, finance, security, UI, audit and delivery documents, alongside hundreds of branches and pull requests. A filename or an old PR title does not establish current authority or implementation status.

This Control Center establishes one discoverable entry point and a repeatable way to answer:

- What exists in the default branch?
- What exists only on another branch or in an open/closed-unmerged PR?
- Which founder decisions are current?
- Which documents are current, historical, conflicting or awaiting reconciliation?
- What is implemented, tested, verified, proposed or still missing?
- What should be done next, and what evidence is required to call it complete?

It must be maintained as the project changes. Never silently delete history to make the repository look tidy.

## 2. Immediate operating decision

RINOVYX has two coordinated delivery tracks:

### Track A — V1 seller and marketplace pilot (immediate priority)
Deliver and verify the seller panel, seller-owned storefront, catalogue, marketplace discovery, identity, order lifecycle and essential financial/operational correctness. The near-term learning target remains ten real small/home businesses.

### Track B — RINOVYX Intelligence Core (long-term architecture, incremental foundations)
Build toward an evidence-backed loop: trusted business data → business context → diagnosis/opportunity → explainable decision → permissioned action → measured outcome → learning.

Track B must not delay Track A. Only introduce shared foundations when they directly improve V1 correctness, observability, security or reduce future migration cost. Advanced prediction, multi-agent expansion and autonomous execution are not V1 prerequisites.

Architecture reference: [RINOVYX Intelligence Core](../architecture/RINOVYX-INTELLIGENCE-CORE-REFERENCE-ARCHITECTURE.md) (currently proposed in PR #425).

## 3. Current approved product decisions that must govern reconciliation

The following founder-approved decisions are newer than several documents currently present on `main`. Where an older document contradicts these decisions, do not implement the older rule. Reconcile the document and record its status; do not rewrite historical evidence as if it had always said the new rule.

### Commerce and catalogue
- Seller panel, seller store and basic marketplace presence are free.
- There is no commercial product-count cap. Reasonable technical resource, file, image and abuse limits remain allowed.
- One order/transaction must create one commission assessment, even if discovered through both the seller storefront and marketplace.
- Commission is fixed at **7%** of final merchandise value after seller discount, excluding tax and shipping:
  `commission = 0.07 × discounted_merchandise_total`.
- Seller commission debt is created when the seller accepts the order, atomically and once per order. It is not deferred until delivery.
- The buyer-to-seller payment arrangement is separate from the seller's commission liability.

### Identity and wallets
- The global RINOVYX account is the canonical buyer-wallet identity.
- Guest checkout must verify mobile ownership before resolving/linking to an existing global account or creating/completing one.
- Store-local customer IDs are not global wallet identities. Unverified phone numbers do not authorize account merging.
- Buyer and seller wallets are separate user-facing accounts backed by a central, auditable, append-only double-entry ledger.
- Buyer debt can be assessed only by RINOVYX after independent contact and evidence review. A seller cannot directly create buyer debt or reduce buyer credit.
- If verified buyer debt exceeds available credit, block new orders only; preserve login, wallet, history and dispute access.
- The proposed seller debt threshold of IRR 1,000,000 is not approved and must not be encoded as policy.

### Commission correction and RINA
- The only approved commission reversal exception is independently verified buyer refusal/non-collection, supported by reliable seller preparation and handover-attempt evidence. Preserve the original event and post a traceable reversal/credit; do not erase history.
- RINA Seller and RINA Marketplace are separate products with separate data scopes. Seller assistance must not read marketplace-private analytics; marketplace intelligence must not read private seller-panel/social data.
- Free advice and content assistance must be distinguished from resource-intensive or operational paid actions. No assistant may claim unimplemented capabilities.
- RINA implementation/activation is staged after the pilot foundations; do not expand V1 into an advanced multi-agent suite.

**Reconciliation warning:** Main-branch documents such as the 2026-12-20 canonical register, master requirements and README still contain older buyer-paid commission, deposit, product-cap or assistant-scope statements. These are known conflicts, not current implementation instructions. PR #423 carries the newer global identity and dual-wallet financial contract but remains unmerged and documentation-only. Keep historical documents; update their current status and authority references in a controlled follow-up.

## 4. Authority and evidence hierarchy

Use this order when sources conflict:

1. **Newest explicit founder-approved decision** for product, business, financial and user-experience policy.
2. **Current approved domain contract** reconciled to those decisions (finance, identity, RINA, privacy, legal, operations).
3. **This Control Center** for navigation, status vocabulary, project-wide priorities and where authoritative artifacts live.
4. **Current Strategic Compass and Master Ecosystem Roadmap** for strategic direction, only where consistent with newer founder decisions.
5. **Implementation evidence:** exact source commit, migration, API, UI, test and exact-head CI results. Code proves implementation only within the inspected commit.
6. **Open PRs and branch-only docs:** proposals or candidate changes until merged; not current mainline behavior.
7. **Historical/archived documents:** retained for traceability, never silently treated as current requirements.

A successful CI run applies only to the exact tested commit. A design document is not implementation. A migration file is not proof it ran in a database. A merged PR is not proof of production deployment.

## 5. Project status vocabulary

Every feature, decision, document, test and work item must use one of these states:

- **PROPOSED** — idea or recommendation, not approved.
- **APPROVED** — founder-approved direction, implementation may not exist.
- **DESIGNED** — contract/architecture documented.
- **IMPLEMENTED** — code exists and is wired into a real application path.
- **TESTED** — relevant tests ran; identify exact commit and results.
- **VERIFIED** — acceptance evidence and relevant security/operational checks pass.
- **ACTIVE IN PRODUCTION** — deployed state confirmed with environment evidence.
- **BLOCKED** — cannot proceed; name the blocker and owner/decision required.
- **SUPERSEDED** — replaced by a newer decision or artifact; retain historical record.
- **ARCHIVED** — no longer active; preserve for traceability.

Do not use “complete”, “ready” or “done” without naming the state and evidence.

## 6. Canonical navigation map

### Start and project-wide control
- [Repository README](../../README.md) — entry point.
- [Repository inventory snapshot](RINOVYX-REPOSITORY-INVENTORY-SNAPSHOT-2027-01-01.md) — all files, branches and PRs observed in the 2027-01-01 snapshot.
- [Strategic Compass and Decision Gates](../strategy/RINOVYX-STRATEGIC-COMPASS-AND-DECISION-GATES.md) — strategic north star, pilot priorities and gates. The latest reconciliation is in PR #425 until merged.
- [Master Ecosystem Roadmap](../product/RINOVYX-MASTER-ECOSYSTEM-ROADMAP.md) — long-term product pillars and staged ecosystem direction.
- [Strategic Operating Principle](../strategy/RINOVYX-STRATEGIC-OPERATING-PRINCIPLE-001.md) — ecosystem coherence; PR #424, unmerged.

### Product and V1
- [Founder-approved V1 model (2026-12-20)](../product/RINOVYX-V1-FOUNDER-APPROVED-CURRENT-MODEL-2026-12-20.md) — historical baseline requiring reconciliation for newer commission, catalogue and assistant decisions.
- [Canonical V1 decision register and engineering audit (2026-12-20)](../audits/RINOVYX-V1-CANONICAL-DECISION-REGISTER-AND-ENGINEERING-AUDIT-2026-12-20.md) — historical baseline; contains stale rules that must not override newer decisions.
- [Master Requirements and Decisions](../rinovyx/RINOVYX-MASTER-REQUIREMENTS-AND-DECISIONS.md) — broad register; reconcile its current section before implementation.
- [Seller Panel UX and Capability Map](../audits/RINOVYX-SELLER-PANEL-UX-AND-CAPABILITY-MAP.md) — UI/capability evidence; verify against current source.
- [Integrated Execution Tracker](../audits/RINOVYX-V1-INTEGRATED-EXECUTION-TRACKER.md) — explicitly archived historical snapshot; do not use as current status.

### Architecture and engineering
- [Intelligence Core Reference Architecture](../architecture/RINOVYX-INTELLIGENCE-CORE-REFERENCE-ARCHITECTURE.md) — proposed long-term architecture in PR #425.
- [Exact-Head Repository Reality Audit](../architecture/RINOVYX-EXACT-HEAD-REPOSITORY-REALITY-AUDIT-001.md) — older audit pinned to its own historical commit; refresh before relying on findings.
- [Core Engine v1](../architecture/core-engine-v1.md), [Architecture Overview](../architecture/overview.md), [Module Boundaries](../architecture/module-boundaries.md).
- [Financial implementation blueprint and work packages](../architecture/) — inspect the exact artifact and commit before treating any blueprint as current or implemented.

### Security, privacy and operations
- `docs/security/`, `docs/privacy/`, `docs/operations/`, `docs/infrastructure/`, `docs/legal/` — domain-specific policies and operational constraints. Each requires owner, effective date, status and evidence.
- [Merge authority](merge-authority.md) — existing repository merge governance; apply it with the stricter founder approval and evidence rules in this Control Center.

### Source code and tests
- `src/api/` — HTTP/API routes.
- `src/core/` — domain/application capability core.
- `src/domain/` — domain calculations and models.
- `src/persistence/`, `src/storage/` — persistence and storage adapters.
- `src/security/` — security and authorization controls.
- `src/agent/` — agent-related implementation; verify actual wiring and scope.
- `migrations/` — forward database migrations.
- `test/` — unit, API, integration, persistence, security and domain tests.
- `.github/workflows/` — CI and workflow definitions.

## 7. Known high-priority PR reconciliation queue

These are navigation flags, not automatic merge recommendations:

| PR | Current subject | Required handling |
|---|---|---|
| [#425](https://github.com/hamidyaghobi70-beep/infinyx/pull/425) | Intelligence Core architecture and Compass reconciliation | Review this Control Center and inventory; keep Draft until cross-document conflicts are reconciled. |
| [#424](https://github.com/hamidyaghobi70-beep/infinyx/pull/424) | Strategic coherence principle | Check consistency with Control Center; documentation-only. |
| [#423](https://github.com/hamidyaghobi70-beep/infinyx/pull/423) | Global buyer identity and dual-wallet financial contract | Required financial/identity contract baseline; documentation-only, implementation still outstanding. |
| [#422](https://github.com/hamidyaghobi70-beep/infinyx/pull/422) | Core Engine evidence reconciliation | Inspect exact head and CI; do not assume RINOVYX pilot scope. |
| [#420](https://github.com/hamidyaghobi70-beep/infinyx/pull/420) and [#421](https://github.com/hamidyaghobi70-beep/infinyx/pull/421) | Buyer-paid 7% platform fee accounting | Conflict with current seller-liable commission decision. Do not merge as-is; preserve for historical evidence or explicitly supersede after review. |
| [#406](https://github.com/hamidyaghobi70-beep/infinyx/pull/406) | Health assurance blockers | Review exact audit findings and relation to pilot release gates. |
| [#405](https://github.com/hamidyaghobi70-beep/infinyx/pull/405) | RINA digital content commerce | Reconcile with the latest two-product RINA scope and V1 deferrals. |
| [#401](https://github.com/hamidyaghobi70-beep/infinyx/pull/401) | Evidence-complete engineering documentation standard | Reconcile and adopt if compatible; avoid duplicate governance standards. |
| [#398](https://github.com/hamidyaghobi70-beep/infinyx/pull/398) | Commerce, growth, campaigns and RINA ecosystem consolidation | Review for overlap with Master Ecosystem Roadmap and Intelligence Core. |
| [#402](https://github.com/hamidyaghobi70-beep/infinyx/pull/402) | Instagram-to-trusted-commerce value proposition | Review as product positioning, not proof of implemented capability. |
| [#400](https://github.com/hamidyaghobi70-beep/infinyx/pull/400) | Migration-count CI alignment | Inspect exact head and actual migration inventory; main snapshot currently contains 129 migration files, highest numbered 201. |
| [#381](https://github.com/hamidyaghobi70-beep/infinyx/pull/381) | Staged integration with migrations 202–204 | Inspect as a branch-only integration candidate; these migrations are not present in the inspected main tree. |
| [#382](https://github.com/hamidyaghobi70-beep/infinyx/pull/382)–[#387](https://github.com/hamidyaghobi70-beep/infinyx/pull/387) | Seller UI, marketplace artwork and visual refinements | Reconcile dependency chain, exact screenshots/source and CI before deciding which PRs supersede others. |
| [#365](https://github.com/hamidyaghobi70-beep/infinyx/pull/365), [#371](https://github.com/hamidyaghobi70-beep/infinyx/pull/371) | Earlier V1 deposit/finance candidates | Must be reconciled against seller-debt-at-acceptance and dual-wallet decisions; do not merge stale buyer-deposit logic as current policy. |

The complete PR inventory and all 512 branch names are in the snapshot artifact. All 221 currently open PRs require eventual triage; this table highlights immediate known conflicts and dependencies only.

## 8. Branch and PR lifecycle — mandatory workflow

Before creating a new branch:
1. Search existing branches and open PRs for the same work.
2. Identify the intended base branch and verify its current SHA.
3. Reuse an existing coherent workstream where safe; otherwise create a clearly named branch.
4. Link the branch to one issue/PR and one canonical artifact.

Before updating or merging a PR:
1. Fetch current PR metadata, diff, changed files, reviews, comments and base/head SHAs.
2. Check whether its base is current and whether it depends on another open PR.
3. Compare the change with current founder decisions and canonical contracts.
4. Inspect tests and CI for the exact head SHA; identify missing or failing evidence.
5. Check migrations, data compatibility, auth, tenant isolation, privacy and rollback.
6. Update the relevant status register and docs.
7. Merge only when all required evidence and approval gates pass.

Before closing, archiving or deleting any branch:
1. Check open/closed/merged PR association.
2. Compare its commits and unique files against `main` and other active branches.
3. Record unique work as merged, superseded, archived or intentionally abandoned.
4. Never delete a branch merely because its PR is closed or its name looks old.

## 9. Document lifecycle and anti-duplication rules

Every durable project document should carry:
- Unique document ID and title.
- Owner/domain and purpose.
- Status from Section 5.
- Effective date and last-reviewed commit.
- Canonical predecessor/successor links.
- Scope and explicit non-goals.
- Evidence references (source paths, commit SHA, PR, test/CI run).
- Known conflicts, dependencies and next action.

When a document is superseded:
- Keep it for historical traceability.
- Add a visible SUPERSEDED banner at the top.
- Link to the replacement and state what changed.
- Remove it from current implementation navigation, not from Git history.

Avoid parallel master documents. Prefer one canonical register per domain and small focused evidence reports.

## 10. Required project registers to maintain

| Register | What it tracks | Minimum required fields |
|---|---|---|
| Founder Decision Register | Approved, proposed and pending founder decisions | ID, date, exact decision, scope, source, conflicts, implementation links |
| Product Capability Register | Every product capability | owner, V1/future scope, status, code, tests, dependencies, next step |
| Architecture/ADR Register | Architecture decisions and alternatives | ADR ID, context, decision, consequences, status, supersedes |
| Repository/Branch/PR Register | Branch and PR lifecycle | branch, head SHA, PR, base, status, unique work, disposition |
| Migration Register | Database schema history | number, purpose, dependencies, checksum, environments applied, test evidence |
| API/Integration Register | Routes, providers and external dependencies | contract, auth, data scope, consumer, failure behavior, tests |
| Security/Privacy Register | Threats, access boundaries and controls | risk, affected data/tenant, control, test, residual risk |
| Test/CI Evidence Register | Exact verification evidence | commit SHA, workflow/run, jobs, result, scope, gaps |
| Pilot Readiness Register | Seller and buyer journey acceptance | criterion, owner, evidence, blocker, go/no-go |
| Operations/Deployment Register | Environments, secrets, storage, backups, monitoring and cost | environment, owner, state, evidence, recovery and cost constraints |
| Open Questions/Hold Register | Unresolved choices and blockers | question, why it matters, options, owner, due gate, affected work |

A register is not complete merely because its heading exists. Populate it from the source tree, branches, PRs and actual tests.

## 11. Immediate next work sequence

1. **Finish repository reconciliation:** inspect all 512 branches and 401 PRs; identify unique branch-only work, duplicate chains, stale PRs and unassociated branches. The snapshot is the starting index, not the final disposition.
2. **Reconcile canonical decisions:** update the 2026-12-20 V1 decision register, founder-approved model, master requirements, README and finance contracts so buyer-paid legacy rules, old product caps and old assistant scopes cannot be mistaken for current decisions.
3. **Build the capability/evidence matrix:** map every V1 capability to source files, routes, migrations, tests, CI evidence, UI, external dependencies and release blockers.
4. **Reconcile migrations and database state:** map every migration number and dependency; separate files in main from branch-only candidates; never infer applied state from file presence.
5. **Verify the seller pilot path end to end:** identity → seller onboarding → store → catalogue → marketplace → buyer order → seller acceptance → commission assessment → fulfilment updates → support/dispute and audit.
6. **Record Intelligence Core foundations:** identify existing event, analytics, context and agent capabilities; classify what is implemented versus design-only; introduce only low-risk foundations that support the pilot.
7. **Produce one ranked execution backlog:** each task has a source, priority, dependency, owner, acceptance criterion, exact test evidence and next action.

## 12. Guardrails

- Do not merge or deploy just to reduce the number of open PRs.
- Do not delete branches or historical docs before uniqueness and dependency review.
- Do not treat a branch as part of main.
- Do not treat a migration file as applied database state.
- Do not call a feature implemented because a UI mock or architecture document exists.
- Do not claim tests passed without exact-head evidence.
- Do not add paid infrastructure, models, services or usage without explicit founder approval.
- Do not expand V1 scope in the name of the long-term vision.
- Keep financial and identity invariants deterministic and auditable; AI must not become the source of truth for balances, commission, account linking or authorization.

## 13. Snapshot and maintenance

The initial full snapshot is [RINOVYX Repository Inventory Snapshot — 2027-01-01](RINOVYX-REPOSITORY-INVENTORY-SNAPSHOT-2027-01-01.md). It records 803 files, 129 migration files (highest numeric migration 201), 11 workflows, 512 branches and 401 pull requests (221 open, 54 merged, 126 closed-unmerged) at the inspected point in time.

Refresh the snapshot after major branch/PR reconciliation, before any branch deletion, before release readiness review, and whenever the default branch changes materially. Keep historical snapshots rather than overwriting evidence without trace.

The first priority-PR review is recorded in [RINOVYX PR Triage Register — Batch 01](RINOVYX-PR-TRIAGE-REGISTER-2027-01-01-BATCH-01.md). It covers PRs #381–#387, #398, #401, #405, #406 and #420–#425. This is a bounded first-pass triage, not completion of all 221 open-PR reviews. It records exact-head CI outcomes, the buyer-paid fee conflict in #420/#421, the non-main dependency chain #381–#387, and the failed historical-migration CI job in #401.

The first selected no-PR branch review is recorded in [RINOVYX Unassociated Branch Triage — Batch 01](RINOVYX-UNASSOCIATED-BRANCH-TRIAGE-2027-01-01-BATCH-01.md). The snapshot contains 121 branches without a PR head association, including `main`; therefore 120 non-main branches need independent review. The unlimited-catalogue branch is a high-priority candidate matching the no-commercial-cap decision, but its current CI fails on a TypeScript syntax error and its unbounded catalogue query needs technical pagination before merge.

**Definition of success:** a new contributor or future assistant can start at this page, find the authoritative decision and implementation evidence for any capability, identify all outstanding work and safely choose the next action without relying on undocumented memory or guessing.
