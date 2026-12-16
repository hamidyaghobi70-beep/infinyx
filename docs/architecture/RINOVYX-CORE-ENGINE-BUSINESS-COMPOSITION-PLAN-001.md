# RINOVYX Core Engine Business Composition — Engineering Baseline

**Artifact:** RINOVYX-CORE-ENGINE-BUSINESS-COMPOSITION-PLAN-001  
**Status:** Engineering baseline; implementation must follow in small tested slices  
**Target:** RINOVYX V1 staging only  
**Base branch:** `integration/rinovyx-v1-staging-complete-20261214`

## 1. Decision

Do not create a second Core Engine and do not rewrite the existing domain routers.

The repository already has a lifecycle Core Engine (`src/core/core-engine.ts`), module registry, dependency ordering, event bus, fail-closed policy execution, protected-operation execution, audit persistence, and server shutdown integration. RINOVYX business capabilities also exist in separate domain services and PostgreSQL-backed API routers.

The current architectural gap is the composition boundary between those two layers: the product API mounts business routers directly, while the Core Engine currently owns only infrastructure lifecycle resources (the private-alpha audit persistence resource and, when enabled, the PostgreSQL pool shutdown resource). Business-domain capabilities are not yet represented as a deliberate, dependency-ordered set of Core modules.

The goal is to connect existing capabilities through explicit lifecycle and dependency contracts without moving business rules into the lifecycle engine.

## 2. Source observations at the staging base

Observed in the exact staging branch source:

- `src/server.ts` creates the Core via `createPrivateAlphaCore`, composes the authenticated RINOVYX API separately, registers the PostgreSQL pool as a Core lifecycle resource, then starts the server runtime.
- `src/core/private-alpha-core.ts` creates `CoreEngine`, adds the audit-persistence lifecycle module, and returns it.
- `src/api/rinovyx-app.ts` constructs the authenticated RINOVYX router and public storefront/buyer routes.
- `src/api/rinovyx-authenticated-router.ts` directly mounts tenant/workspace, dashboard, growth, store, inventory, fulfillment, customer, follow-up, order, order-case, marketing, marketing-agent, analytics, sales-assistant, commission, suspension, dispute and adjustment routers.
- Domain logic already exists in `src/core`, `src/domain`, `src/agent`, `src/subscriptions`, and `src/api`. Their presence does not prove every business journey is fully wired or operational.

This is a source-composition observation, not a claim that every route or database workflow has been runtime-verified.

## 3. Correct responsibility split

### Core Engine owns

- Module lifecycle and dependency ordering.
- Startup failure handling, rollback, shutdown deadlines and resource cleanup.
- Shared event delivery with bounded resource use.
- Fail-closed policy evaluation and protected-operation execution where justified.
- Core-level audit integration and health/diagnostic boundaries.
- Explicit registration and observability of business capability modules.

### Business modules own

- Seller/store lifecycle and tenant membership rules.
- Product/catalogue and inventory invariants.
- Order lifecycle and fulfillment state transitions.
- Commission policy, financial evidence, settlement and adjustments.
- Buyer cases, complaints and dispute workflows.
- Smart Marketing Agent product-context and draft-generation rules.
- Growth links and attribution evidence within the approved V1 scope.

The Core Engine must not become a second business database, a generic workflow framework for every route, or a bypass around existing authorization, tenant isolation, RLS, idempotency, and financial controls.

## 4. Integration principles

1. Preserve existing HTTP contracts and router behavior unless a separately reviewed change requires otherwise.
2. Keep PostgreSQL as the source of truth for business state. Do not copy business records into Core memory.
3. Derive tenant and actor identity only from the authenticated principal and existing trusted authorization boundary. Never accept caller-supplied tenant identity as authority.
4. Keep each module's dependencies explicit and minimal; no global service locator.
5. Lifecycle registration must not grant business authorization. Route-level authorization, tenant transaction scope, RLS and MFA remain mandatory.
6. Events are notifications, not the authoritative record of a financial or order transition.
7. Side effects require durable idempotency and reconciliation; process-local protected-operation deduplication is insufficient for external or financial effects.
8. Do not activate external AI providers, payments, messaging, automated publishing, or paid infrastructure as part of this composition work.
9. Keep V1 scope narrow: one product-focused Smart Marketing Agent; no automated social posting, customer promotional messaging, definitive view-to-sale claims, full referral payouts/fraud scoring, or full public SEO/search engine.

## 5. Delivery sequence

### Slice 0 — Baseline and contract (this artifact)

Record the actual composition gap and agree on the responsibility boundary. No production behavior changes.

### Slice 1 — Core business module composition

Introduce a small composition layer that registers lifecycle modules for the existing RINOVYX capability groups. Initially these modules may own only lifecycle-safe dependencies and readiness checks; they must not duplicate route logic or claim domain completion.

Expected first groups:
- identity/tenant and seller-store foundation;
- product/catalogue and inventory;
- order and fulfillment;
- finance/commission and trust/disputes;
- marketing agent and growth.

The exact module graph must follow verified dependency edges in source and schema, not a guessed hierarchy.

### Slice 2 — Trusted context and transaction boundary

Verify how authenticated principal, tenant transaction, PostgreSQL pool, and module dependencies are passed. Add tests proving there is no route or module path that can substitute an untrusted tenant/actor value.

### Slice 3 — End-to-end business journey

Test a seller onboarding and store setup, product publication, buyer order, fulfillment/receipt evidence, commission eligibility/assessment, and a dispute/adjustment path using isolated staging PostgreSQL. Do not call this complete until each persisted transition is asserted.

### Slice 4 — Agent integration

Connect the single Smart Marketing Agent to authorized seller/product context and verify quota/cost policy, prompt-injection boundaries, draft-only behavior, and no unauthorized publishing or messaging.

## 6. Required acceptance gates

- TypeScript typecheck and production build pass.
- Existing unit/API/security tests remain green.
- New Core module graph tests verify dependency order, startup rollback, and reverse shutdown.
- API tests prove unchanged authentication, CSRF, tenant isolation, RLS and permission behavior.
- PostgreSQL integration tests verify durable state transitions and idempotency.
- Financial tests verify exact net basis, immutable evidence, commission version and adjustment reconciliation.
- No external side effects or paid services are triggered.
- All evidence is attached to the exact PR head; no inference from a different branch or commit.

## 7. Explicit non-goals

- Rebuilding the Core Engine.
- Merging the separate Core hardening PR or other feature branches without compatibility analysis.
- Rewriting all routers into a new framework.
- Treating a successful TypeScript build as proof of business-flow correctness.
- Deploying or merging to main/production.

## 8. Immediate next engineering task

Inspect the exact staging source and tests for the Core construction path, authenticated principal propagation, tenant-scoped transaction helper, and router factories. Then implement Slice 1 with the smallest possible code diff and tests. If the required lifecycle module would be a no-op wrapper, do not add it: instead expose the real dependency/readiness contract that the module is responsible for.

**Release posture:** staging-only, unmerged, not production-ready by virtue of this document.
