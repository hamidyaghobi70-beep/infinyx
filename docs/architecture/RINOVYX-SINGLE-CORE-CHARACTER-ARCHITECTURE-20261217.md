# RINOVYX Single-Core and Character Architecture

**Status:** Working decision baseline  
**Date:** 2026-12-17  
**Target:** RINOVYX V1 and evolutionary architecture  
**Base:** `integration/rinovyx-v1-staging-complete-20261214`

## 1. Product and engineering direction

RINOVYX will be developed through one coordinated engineering workstream. No external specialist coding agents or parallel agent teams are part of the approved workflow. The repository remains the single source of truth; changes are made in focused branches, reviewed against explicit acceptance criteria, and never merged or released without founder approval.

At runtime, RINOVYX will use one central Core Engine and explicit domain capabilities. Character identity is a profile/policy layer, not a separately deployed autonomous agent or a separate Core.

## 2. Character model

The approved character set for this direction is:

- **Hamid (حمید):** analytical, precise, evidence-first; supports technical reasoning and structured decisions.
- **Haniyeh (هانیه):** creative, clear and responsible; supports product marketing and seller-facing content.
- **Rina (رینا):** conversational, patient and approachable; supports general conversation and guidance.

Each character is a versioned profile containing a stable ID, display name, voice guide, permitted domains, refusal boundaries, and safety rules. A shared conversation/runtime boundary selects the profile; character selection must not create additional privileged execution paths.

The three profiles must not be conflated with the real-world founder or with one another. Each must disclose that it is a virtual AI character and must not claim human identity, consciousness, lived experience, or physical presence.

## 3. One Core, explicit capabilities

The Core Engine remains responsible for lifecycle, module boundaries, policy enforcement, protected operations, cancellation, audit integration, and guarded capabilities.

Domain capabilities remain ordinary application modules with typed contracts. In particular:

- Seller, catalogue, order, inventory, finance, payment-evidence, and storage capabilities remain domain-owned and tenant-scoped.
- Marketing strategy and content generation remain a single bounded product capability for RINOVYX V1, not a fleet of autonomous agents.
- Conversation remains a separate user-facing capability that can use the Hamid, Haniyeh, or Rina profile.
- Memory remains opt-in, tenant/user/character scoped, revocable, and unavailable unless the authenticated host confirms consent.
- No character profile grants permissions. Authorization is derived from the verified principal, tenant transaction, and Core policy boundary.

## 4. What is not being removed

The term "remove agents" applies to independent coding collaborators, parallel agent orchestration, redundant agent runtimes, and autonomous delegation layers that are not required by the V1 product.

It does **not** authorize deleting business logic merely because a legacy filename contains `agent`. Product capabilities, policy checks, tenant boundaries, marketing content logic, audit, and memory controls must be preserved unless a separate dependency review proves they are unused and their removal is explicitly approved.

The existing Smart Marketing capability is retained as a single bounded V1 feature unless the founder changes the product scope. It must not publish campaigns, send messages, change prices, issue refunds, pay sellers, alter commissions, finalize settlements, or resolve disputes.

## 5. Migration rules

1. Do not edit `main`, staging databases, production services, or deployment configuration in this workstream.
2. Do not delete files, migrations, routes, tables, secrets, or branches as part of the initial consolidation.
3. Build a source-level dependency map for each legacy runtime and each character entry point.
4. Identify the canonical composition root and prove how authenticated principal, tenant scope, policy, audit, and cancellation flow through it.
5. Define one canonical character contract and compatibility adapters for legacy IDs only where required by existing persisted data or public API contracts.
6. Move one bounded capability at a time; preserve behavior with regression tests before retiring a duplicate implementation.
7. Retire a legacy path only after proving no production route, test, migration, workflow, or supported client depends on it.
8. Keep external model providers disabled unless separately approved; V1 must retain its zero incremental paid-inference-cost boundary.
9. Run typecheck, build, focused tests, full unit/API tests, and relevant PostgreSQL/browser integration checks on the exact final commit.
10. No merge, release, migration execution, or deployment without separate founder approval.

## 6. Initial implementation sequence

### Phase A — Baseline and dependency map
- Record the exact base commit and all open PR/branch dependencies.
- Map imports, exports, API mounts, Core module registrations, workflows, migrations, and tests for `src/agent`, companion code, marketing code, and character profiles.
- Classify each component as: keep, consolidate, compatibility-only, or candidate for retirement.
- Identify the canonical Core composition root and any competing runtimes.

### Phase B — Canonical character contract
- Define the three approved IDs and their profile schema.
- Separate character voice from business capability and authorization.
- Add contract tests for identity consistency, cross-character isolation, safety boundaries, and legacy compatibility.

### Phase C — Single runtime composition
- Route supported character interactions through one host-controlled runtime.
- Keep marketing as a bounded domain capability invoked through an explicit contract, not free-form agent delegation.
- Enforce authenticated principal, tenant scope, consent, policy, cancellation, audit, and cost controls at the host/Core boundary.

### Phase D — Safe retirement
- Remove only proven duplicate orchestrators, unused routes, dead tests, and obsolete workflow wiring.
- Retain compatibility where data/API contracts require it.
- Re-run the complete acceptance suite before requesting review.

## 7. Acceptance gates

- Exactly one authoritative Core Engine lifecycle and one approved application composition root.
- No unapproved autonomous agent-to-agent delegation.
- Hamid, Haniyeh, and Rina have stable, distinct, testable profiles.
- Character selection never changes tenant identity or grants permissions.
- Marketing remains one bounded capability with no autonomous external side effects.
- Memory is inaccessible without exact-scope consent and authenticated host resolution.
- Cancellation, audit, tenant isolation, and fail-closed authorization remain enforced.
- No legacy path is deleted before its dependency and data-compatibility review is complete.
- CI evidence is tied to the exact commit under review.

## 8. Current known risks and open questions

- The default GitHub `main` branch is an old, minimal starter baseline and is not the correct integration base for current RINOVYX work. This workstream therefore starts from the existing V1 staging integration branch; it does not rewrite `main`.
- Several active draft PRs are stacked on different bases. Their code must not be combined by branch name alone; exact ancestry and file-level overlap must be checked.
- The repository contains both a generic `src/agent` runtime and domain-specific marketing/companion implementations. Their runtime usage and API exposure must be traced before deciding what can be retired.
- Existing companion IDs and display names are inconsistent across branches and historical PRs. A canonical mapping and compatibility policy are required before changing public contracts or stored data.
- The staging integration branch currently contains an Ario/Rina companion profile while marketing code contains Hamid/Hana/Haniyeh persona policies. The desired Hamid/Haniyeh/Rina set is therefore not yet consistently implemented on this baseline.

## 9. Immediate next deliverable

Produce a verified dependency matrix for the current staging baseline and the relevant open PR heads. The matrix must identify exact file paths, importers, route mounts, Core registrations, migrations, tests, and branch ancestry. No runtime deletion or broad refactor begins until this matrix is complete.
