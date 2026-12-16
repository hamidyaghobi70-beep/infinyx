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


## 9. Slice 2 investigation — trusted seller context and first safe vertical

The exact staging source was inspected for `src/server.ts`, `src/core/private-alpha-core.ts`, `src/api/rinovyx-app.ts`, `src/api/rinovyx-authenticated-router.ts`, `src/security/authorized-tenant-operation.ts`, and `src/persistence/tenant-transaction.ts`.

### Verified request path

1. The host creates the lifecycle Core independently from the authenticated API composition.
2. The authenticated API is mounted behind the OIDC-backed session and CSRF boundary.
3. The store router obtains its principal through `getAuthenticatedPrincipal(request)`; a tenant selector from the request is not trusted by itself.
4. `runAuthorizedTenantOperation` invokes `withTenantTransaction`, which validates the authenticated principal, establishes transaction-local tenant/user settings, proves active membership, and binds an unforgeable in-process transaction context.
5. The permission check and domain query execute inside that tenant transaction; forced RLS remains an independent database boundary.

### Important Core limitation

`ProtectedOperationCaller.actorId` is explicitly caller-supplied authorization data; it is not an authenticated principal. The Core protected-operation executor validates the shape of that value and applies its policy engine, but does not independently prove that the actor is the OIDC-authenticated user or a member of the selected tenant. The default policy engine is deny-by-default.

**Decision:** do not route tenant-owned HTTP operations through `core.protectedOperations.execute` yet. Passing `principal.userId` as `actorId` would not close the trust gap. Do not copy a tenant ID, membership, or permission into an unverified policy context and treat it as authority.

### First safe vertical: seller-store profile read

The first candidate is the existing `GET /store/profile` read path. It is low-risk and non-mutating, and it already has the required authenticated-principal, tenant-membership, permission, transaction and RLS controls.

For the initial integration proof, preserve the current route and its authorization path. The Core may own lifecycle/readiness dependencies for the seller-store capability, but must not become a second authorization layer or bypass the established transaction. No route behavior should change merely to make the architecture diagram look more integrated.

Before any future request-path invocation of a Core protected operation, a separately reviewed host-owned trust bridge is required. Its contract must derive actor and tenant context from a validated authenticated principal and the live authorized tenant transaction; it must not accept caller-constructed identity claims. That is a security-boundary change and requires explicit approval before implementation.

### Tests required before enabling a Core request-path adapter

- Anonymous request: 401; no domain query.
- Authenticated user without active tenant membership: denied; no profile data returned.
- Active member without `tenant.read`: denied; no profile data returned.
- Authorized member: only the selected tenant's profile is returned.
- A tenant selector changed between requests cannot reuse a prior transaction context.
- A transaction context cannot be forged by constructing an object with matching fields.
- A transaction retained after callback completion cannot execute further queries.
- Core stopped/not ready: no Core-owned operation is admitted; existing API authorization behavior remains unchanged.
- The same actor ID supplied manually to the Core cannot substitute for an authenticated principal.
- No image-engine route, upload, storage adapter, or image metadata contract is changed by this slice.

**Current outcome:** investigation and design only. No security boundary, route, migration, database state, secret, deployment, or financial behavior has been changed.


## 10. Readiness-module review and verification evidence

The separate Core readiness implementation in PR #286 was reviewed at its exact head. It registers five lifecycle capability groups:

- seller-store → PostgreSQL pool;
- product-catalogue → seller-store;
- order-fulfillment → product-catalogue;
- finance-trust → order-fulfillment;
- marketing-growth → product-catalogue.

The current implementation performs static `to_regclass` presence checks for 15 relations. It does not read tenant rows, run domain workflows, prove grants or RLS behavior, validate required columns/constraints/indexes/functions, or expose a domain-operation port. The event named `rinovyx.core.capability.ready` therefore means **the configured relation-presence checks passed and the lifecycle module started**; it must not be presented to operators or the product UI as proof that the capability is fully operational.

The host-level `assertRinovyxSchemaReady` check also verifies table presence only. It explicitly does not establish grants, RLS policy correctness, schema equivalence, backup readiness, or data correctness. These limitations must remain visible in health reporting and release decisions.

### Acceptance boundary for the next implementation slice

Do not expand the five modules into empty service wrappers. A module should gain a runtime dependency only when it owns a real lifecycle-managed resource or a clearly defined, tested domain capability. For request-scoped seller operations, the existing authenticated router and tenant transaction remain authoritative until a reviewed trust bridge is approved.

For the first seller-store vertical, the next safe engineering increment is a contract/test harness around the existing authorized profile-read operation—not a parallel route and not a second database transaction. Any adapter must receive the already-authorized transaction capability and must not accept raw request tenant IDs, caller-created actor IDs, or reconstructed membership claims.

### Verification record for this document update

- The document update commit `ea860eb147b11dded0203f5944ef8b144dad0bf4` was verified present on the feature branch.
- CI run `49762751418`: completed successfully on that exact commit.
- Browser E2E run `49762751284`: completed successfully on that exact commit.
- These checks validate the repository workflows attached to the document-only change; they do not prove a live PostgreSQL business journey or production readiness.

**Release posture remains unchanged:** no merge, deployment, migration, database write, secret change, financial activation, or Product Image Engine modification.


## 11. Transaction-capability contract — source verification

A focused source review of the staging implementation confirms that the tenant transaction already provides a useful opaque capability boundary:

- `withTenantTransaction` accepts only an authenticated principal and a tenant selector, then establishes transaction-local RLS settings and verifies active membership before invoking application work.
- The transaction object is frozen and its authorization context is held in a module-private `WeakMap`; callers cannot forge that context by constructing an object with matching public fields.
- `getTenantTransactionContext(transaction, principal)` rejects unknown transaction objects and, when supplied, rejects a principal whose verified user ID does not match the transaction context.
- The transaction's `query` method is guarded by a private active flag. It rejects use after the callback completes, including after commit/rollback.
- `runAuthorizedTenantOperation` performs the permission decision inside that same transaction before calling the domain callback. The profile read already follows this path with `tenant.read`.

### Adapter decision

Do not create a second transaction, serialize the transaction context into Core input, or pass actor/tenant claims through `ProtectedOperationCaller`. The current transaction object is a capability, not a DTO.

For a future Core integration proof, the only acceptable shape is a host-composed callback invoked *inside* the existing `runAuthorizedTenantOperation.execute(transaction)` callback. The callback may receive the live transaction object as an in-process capability, but it must not retain it beyond the callback. The route remains responsible for principal extraction and permission selection. No new authorization decision is inferred from caller-supplied Core attributes.

This is still a design contract, not an instruction to wire the Core protected-operation executor. The executor's policy/audit semantics and the transaction's permission/RLS semantics are separate concerns; combining them safely requires an explicit design for policy ownership and failure behavior. Until that is approved, keep the current route unchanged.

### Minimal proof-of-contract test cases

1. A real transaction object returned inside an authorized callback is accepted by `getTenantTransactionContext` for the same principal.
2. A plain object with copied transaction fields is rejected.
3. The same transaction object paired with a different authenticated principal is rejected.
4. The transaction query capability rejects calls after the authorized callback settles.
5. The profile query is executed only after `tenant.read` has been allowed.
6. Denied membership or permission paths execute no profile query.
7. No call to `core.protectedOperations.execute` is introduced by this proof.

No code in the authorization, transaction, image-engine, or financial paths was changed by this investigation.
