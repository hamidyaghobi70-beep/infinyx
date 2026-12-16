# RINOVYX Single-Core Integration Dependency Matrix

**Date:** 2026-12-17  
**Working branch:** `work/rinovyx-single-core-integration-20261217`  
**Candidate integration base:** `fix/rinovyx-core-inventory-release-20261216`  
**Product target:** RINOVYX V1

## Decision

Use the current V1 staging lineage plus the Core business-capability line represented by PR #297 and its inventory-release continuation PR #298 as the next integration candidate. Do not combine the older Core-runtime or multi-agent lab branches wholesale.

This is a branch-level engineering decision only. It does not merge PRs, deploy services, execute migrations, or approve release.

## Verified ancestry and change surface

All comparisons below were made against the named refs in this repository.

| Ref / PR | Comparison evidence | Decision |
|---|---|---|
| V1 staging baseline `integration/rinovyx-v1-staging-complete-20261214` | Reference baseline for current V1 work | Keep as historical integration baseline |
| PR #297 candidate `feat/rinovyx-core-seller-store-capability-20261216` | 116 commits ahead, 0 behind; 31 changed files | Candidate business-capability integration line |
| PR #298 candidate `fix/rinovyx-core-inventory-release-20261216` | 146 commits ahead, 0 behind; 33 changed files | Preferred continuation: exactly 30 commits and 6 changed files beyond the #297 candidate |
| Core business readiness `feat/rinovyx-core-business-readiness-20261216` | 15 commits ahead, 0 behind; 5 files | Included in the business-capability composition lineage; retain readiness checks |
| Composition plan `feat/rinovyx-core-business-composition-staging-20261216` | 4 commits ahead, 0 behind; one architecture document | Use as design evidence, not as an independent runtime |
| PR #278 Core hardening line | Its PR description identifies `integration/infinyx-core-runtime-v1` as base; comparing that old base to current V1 staging reports unrelated history (3,800 commits behind) | Do not merge or cherry-pick by branch name; re-evaluate individual security fixes only if a concrete gap is found |
| PR #277 real-engine lab adapters | Lab lineage diverges from V1 staging; 117 commits ahead and 534 behind | Do not merge as a bundle; its Hamid/Hana identity set conflicts with the approved Hamid/Haniyeh/Rina set |
| PR #275 durable agent task foundation | Its own PR description says executor is not wired to trusted HTTP/server composition; its branch is on the divergent lab lineage | Do not activate as a V1 runtime; retain only if a later product requirement proves durable background tasks are needed |
| PR #285 composition baseline | Documentation of the Core/API composition gap | Keep as supporting analysis; the #297/#298 implementation now provides concrete composition code to review |

The #298 comparison against #297 reports exactly these six additional changed paths:

- `docs/architecture/RINOVYX-ORDER-MANAGEMENT-MVP-CONTRACT.md`
- `src/api/rinovyx-order-router.ts`
- `src/core/rinovyx-order-inventory-capability.ts`
- `test/api/rinovyx-order-router.test.ts`
- `test/core/rinovyx-order-inventory-capability.test.ts`
- `test/security/postgres-rls.integration.test.ts`

## Composition map on the #298 candidate

| Layer | Concrete source | Responsibility / boundary |
|---|---|---|
| Process composition | `src/server.ts` | Creates one `CoreEngine`, creates the PostgreSQL pool, constructs seller/order capabilities, injects capability ports into the authenticated API app, registers lifecycle modules, starts the shared server runtime |
| Core lifecycle factory | `src/core/private-alpha-core.ts` | Creates the authoritative lifecycle Core; business capability modules are registered by the server composition root |
| Runtime lifecycle | `src/core/server-runtime.ts` | Starts Core before serving, drains HTTP before Core shutdown, and shares the bounded shutdown budget |
| Business readiness | `src/core/rinovyx-business-readiness-modules.ts` | Adds lifecycle readiness gates for seller/catalogue/order/finance/marketing schema presence; explicitly does not claim to prove grants, RLS or tenant data access |
| Seller capability | `src/core/rinovyx-seller-store-capability.ts` | Tenant-transaction-bound seller profile and product catalogue operations |
| Order capabilities | `src/core/rinovyx-order-read-capability.ts`, `src/core/rinovyx-order-draft-capability.ts`, `src/core/rinovyx-order-fulfillment-capability.ts`, `src/core/rinovyx-order-inventory-capability.ts` | Lifecycle-managed order reads, draft writes, fulfillment and stock reservation/release |
| Authenticated API composition | `src/api/rinovyx-app.ts`, `src/api/rinovyx-authenticated-router.ts` | Composes HTTP routes behind the OIDC/BFF boundary and passes narrow Core capability ports |
| Route authorization | `src/api/rinovyx-order-router.ts`, `src/api/rinovyx-store-router.ts`, `src/api/rinovyx-fulfillment-router.ts` | Keeps trusted-principal extraction, membership/permission checks, tenant transaction creation, input validation, response mapping and security audit in the host/API layer |
| Tenant identity | `src/persistence/tenant-transaction.ts` and `src/core/authenticated-principal.ts` | Core derives tenant/actor context from the live authorized transaction and matching principal; no character profile or request selector can grant identity |
| Marketing capability | `src/core/rinovyx-marketing-agent-capability.ts`, `src/api/rinovyx-marketing-agent-router.ts` | The single V1 Smart Marketing Agent is now a Core lifecycle module; the HTTP adapter retains trusted-principal/tenant authorization, product evidence loading, durable AI usage reservation and audit, then invokes a narrow Core-owned execution port |
| Companion identity | `src/api/rinovyx-companion-router.ts`, `src/core/rinovyx-character-contract.ts` | Hamid and Rina remain companion profiles; character selection remains presentation-only and cannot grant tools or authority |

## Character and capability contract

Canonical character IDs for the product are:

- `hamid`: analytical and evidence-first assistant profile.
- `hanieh`: marketing/content profile for the single bounded V1 marketing capability (display name: Haniyeh).
- `rina`: conversational guidance profile.

Character profiles are presentation and behavior configuration only. They must never grant authorization, choose a tenant, bypass policy, or own privileged tools. Principal, tenant transaction, permission, consent, audit and cancellation are resolved by the authenticated host/Core boundary.

The marketing feature remains one bounded V1 capability. Do not create a planner/router/worker fleet or autonomous external side effects. Keep campaign publishing, outbound messaging, price changes, refunds, commissions and settlement outside its authority.

## Verification results and remaining risks

1. Core composition is verified at the server composition root: one Core instance receives the seller, order, inventory and Smart Marketing Agent lifecycle modules; their ports are injected into the authenticated API app.
2. Capability execution is guarded by Core lifecycle state. Marketing fails closed before Core start, after Core stop, when schema readiness fails, and when its HTTP capability port is absent.
3. The marketing HTTP adapter retains the authenticated principal, tenant authorization, product evidence loading, durable AI usage reservation/settlement, idempotency and audit boundary. Its Core port is draft-only.
4. The #298 inventory capability reserves and releases stock in the caller's tenant transaction, uses order/reservation/product locking, records inventory events and has idempotency and PostgreSQL RLS coverage.
5. The canonical character contract and compatibility mapping are implemented and tested. Character profiles remain presentation-only and cannot grant authority.
6. The mounted API exposes marketing analysis, recovery and reply drafting under the single Smart Marketing Agent namespace; no separate analytics-agent or sales-assistant namespace is exposed.
7. The generic `AgentModule` / `AgentRuntime` implementation is not registered by the inspected server composition. Keep it dormant; do not delete it until all imports, exports, tests and persisted/runtime dependencies have been checked.
8. Do not delete legacy routes, migrations, tests, or branches until import, workflow, migration, API and persisted-data dependencies are proven absent.

## Next implementation sequence

1. Keep the latest full CI run green on the exact PR head before any merge or release decision.
2. Review and synchronize the three-commit ancestry drift between the stacked #298 base and this working branch. Preserve both PRs and do not merge or rebase without an explicit, reviewed integration step.
3. Continue the Core-boundary audit for remaining business capabilities; migrate only a bounded capability at a time with tenant, authorization, audit, lifecycle and integration tests intact.
4. Re-run the complete test suite after each runtime change, then request explicit approval before merge, release, deployment or database migration.

## Safety and scope

No production or staging database was accessed. No migration was executed. No deployment, merge, release, branch deletion, secret change, or paid provider activation was performed. The candidate branch is for review and continued engineering only.


## Implemented on this working branch

The identity and single-Core integration slice now adds:

- `src/core/rinovyx-character-contract.ts`: canonical `hamid`, `hanieh`, and `rina` profile registry, explicit historical selector aliases (`ario` → `hamid`, `hana`/`haniyeh` → `hanieh`), virtual-character disclosure, and a host-only authorization declaration.
- `src/api/rinovyx-companion-router.ts`: accepts canonical `hamid` while retaining `ario` as a request compatibility alias; responses identify Hamid canonically. Haniyeh remains outside the companion endpoint because marketing is a separate bounded capability.
- `test/core/rinovyx-character-contract.test.ts` and updated `test/api/rinovyx-companion-router.test.ts`: cover the three identities, legacy mapping, separation of marketing from companion, and non-privileged character boundaries.

This is an incremental API compatibility change. The local responder still uses an internal legacy Ario selector behind the route adapter; that internal name is intentionally not exposed as the canonical product identity. The character contract, companion compatibility tests, and Core-owned marketing lifecycle tests passed in CI run #10415 on the code head `3c19e32c928b716008dec585b8ef62488b78ce1a`.


## Compatibility and security verification corrections

- The canonical marketing identifier remains the repository's established `hanieh` value to avoid breaking persisted selectors and existing API/test contracts. `haniyeh` and `hana` are accepted as compatibility aliases; `ario` resolves to `hamid`.
- Canonical character profiles are frozen at runtime, and profile selection remains non-authoritative for identity and permissions.
- CI was expanded to include the `fix/rinovyx-*` and `work/rinovyx-*` branch families so stacked Core work receives the same verification workflow.
- CI inspection exposed an existing critical development-dependency advisory: Vite 7.3.7 is affected by GHSA-p4f5-76q4-ffq7. The dependency and lockfile are updated to Vite 7.3.8, the fixed release, without a major-version change.
- The first full unit/API run on the earlier identity spelling found four pre-existing marketing contract assertions that require the established `hanieh` identifier. The canonical contract has been corrected to preserve that compatibility. The code head `3c19e32c928b716008dec585b8ef62488b78ce1a` passed CI run #10415: Ubuntu and Windows Node 22 full unit/API suites, Node 24 security suites, TypeScript checks, builds, PostgreSQL RLS integration, historical migration upgrade, Keycloak/BFF interoperability, and dependency audit.\n\n## Core-owned Smart Marketing Agent integration
\nThe working branch now introduces `src/core/rinovyx-marketing-agent-capability.ts`. It owns the single V1 marketing orchestrator and operation-policy gateway behind a narrow `RinovyxMarketingAgentCapabilityPort`. Its Core module depends on the `rinovyx-marketing-growth` readiness module and admits execution only while Core is running.\n\n`src/server.ts` creates the capability once, injects its port through `src/api/rinovyx-app.ts` and `src/api/rinovyx-authenticated-router.ts`, and registers its lifecycle module with the same Core instance as seller and order capabilities. `src/api/rinovyx-marketing-agent-router.ts` continues to own authentication, tenant authorization, product-record loading, durable AI usage accounting, idempotency, and security audit; it no longer constructs a separate marketing orchestrator or operation gateway. A missing/stopped Core capability fails closed with HTTP 503.\n\n`test/core/rinovyx-marketing-agent-capability.test.ts` verifies pre-start and post-stop denial, Core lifecycle admission, and canonical Haniyeh output even when a legacy Hamid selector is supplied. `test/api/rinovyx-marketing-agent-core-gate.test.ts` verifies fail-closed behavior before database access when the Core port is absent. The PostgreSQL integration test now starts and stops the same Core-owned capability. No provider publication, external messaging, campaign publishing, or financial side effect was added. This integration is a draft-generation boundary only.

## Current verification and dependency lineage

- The #298 base branch now pins Vite 7.3.8 in both `package.json` and `package-lock.json`; the old 7.3.7 tarball is absent from the lockfile.
- CI run #10419 on base head `aa7975b3f89ddea126eb7c5f0600f60e57d70499` passed Ubuntu/Windows Node 22 suites, Node 24 security suites, PostgreSQL RLS, historical migration upgrade, Keycloak/BFF interoperability, and dependency security audit. macOS Node 24 remained queued at the last inspection; the separate browser E2E run #4367 passed.
- The working branch has the same Vite 7.3.8 pin and integrity metadata. The current comparison is diverged: the base branch contains 3 commits not present in the work branch, while the work branch contains 83 commits not present in the base. The compared file differences are limited to CI branch-pattern lines and the Vite dependency update already present in the working branch. Do not merge or rebase automatically; preserve the stacked PR relationship and resolve ancestry only as a deliberate integration step.
- CI run #10446 passed all nine jobs on documentation head `3a5cfcacebca3ce9086978dfb576e4e882ac5196`; CI run #10447 also passed all nine jobs on documentation head `806979b699001157058e6189444edec6a6fbcda0`.\n

## Follow-up Core-boundary audit — 2026-12-17

A focused read of the current HTTP composition found that the Core-owned draft-generation capability is not yet the complete boundary for every operation exposed under the single Smart Marketing Agent namespace:

- `src/api/rinovyx-analytics-agent-router.ts` now reads tenant-authorized 30-day aggregates in the HTTP adapter and delegates all deterministic funnel calculations to `src/core/rinovyx-marketing-analytics-capability.ts`. The capability is injected through the server composition root, depends on `rinovyx-marketing-growth`, and fails closed before database access when absent or outside the running Core lifecycle. The route retains principal, tenant, `report.read`, transaction and audit controls.
- `src/api/rinovyx-sales-assistant-router.ts` constructs deterministic reply suggestions directly in the HTTP adapter. It does not send messages or call an external provider, and retains tenant authorization and audit, but its suggestion logic is not a Core-owned capability.
- `src/api/rinovyx-follow-up-router.ts` now loads tenant-scoped customer/follow-up evidence in the HTTP adapter and delegates the deterministic suggestion to `src/core/rinovyx-marketing-recovery-capability.ts`. The Core capability depends on `rinovyx-marketing-growth`, is injected through the server composition root, and fails closed before database access if absent or outside the running Core lifecycle. The route retains customer permission checks, transaction scope and audit; the capability cannot create tasks or send messages.
- `src/api/rinovyx-marketing-router.ts` owns campaign CRUD/state transitions and a local-template `generate-draft` operation in the HTTP adapter. The route explicitly does not publish content, buy ads, message customers or invoke paid AI. Nevertheless, campaign domain behavior is still API-owned rather than exposed through a Core capability port.
- The authenticated router mounts these handlers under the common `/marketing/agent/...` and `/marketing/campaigns` paths; the separate analytics and sales assistant router filenames do not create public agent namespaces.

This is an architectural ownership/lifecycle consistency gap, not evidence of an authorization bypass: the inspected handlers retain their tenant-scoped authorization and audit paths, and no outbound or financial side effect was found in these three implementations. Do not remove or disable them as a shortcut.

Recommended next bounded slice: introduce narrowly typed Core capability ports for deterministic seller-reviewed reply drafting and campaign workspace/template operations; register each with the same Core lifecycle and readiness dependencies; inject ports through the existing composition root; keep principal extraction, permission checks, tenant transactions, input validation and audit in the HTTP adapter. Add tests for pre-start/post-stop fail-closed behavior, tenant isolation, permissions, audit outcomes, and preservation of the no-publish/no-send/no-financial-side-effect boundary. Keep this as a separate implementation slice after the current CI head is green; do not broaden V1 into an agent fleet.



## Additional seller/order composition findings — 2026-12-17

The same audit checked the adjacent seller and order adapters so the remaining work is not mistaken for a marketing-only gap:

- `src/api/rinovyx-store-router.ts` injects the Core seller-store port for profile reads/updates, product catalogue read/create/update/archive, and storefront read/configure/publish/unpublish. Profile update validation, authenticated principal extraction, permission checks, tenant transaction creation, slug-conflict mapping and explicit security audit remain in the HTTP adapter. The capability parameter is still optional for compatibility, so the router retains direct-SQL fallback branches when no port is supplied; the production server composition supplies the Core port.
- `src/api/rinovyx-order-router.ts` injects Core ports for order reads, draft order creation/update and inventory reserve/release. Buyer-contact disclosure, seller payment-receipt attestation, and order status/financial snapshot transition logic remain in the HTTP adapter. The order capability ports are optional; selected paths retain fallback SQL when a port is absent.
- `src/api/rinovyx-fulfillment-router.ts` injects Core read/fulfillment ports in the production composition, but both are optional and the router retains direct SQL fallback state-machine logic.
- The production `src/server.ts` composition does pass the currently available seller, order and fulfillment capability ports. The findings above describe incomplete domain ownership and alternate-composition fallback paths; they do not establish that the production composition omits those ports.

These routes retain their own authenticated-principal, permission, tenant-transaction and audit boundaries. The remaining work is to move the domain decisions/transaction operations behind required Core ports while keeping authorization and transaction creation at the trusted host boundary. Before making a port mandatory, update all direct router tests and any non-production composition callers to inject an explicit test capability; do not silently delete fallback behavior until caller coverage is proven.

Priority order for the next Core slices:
1. Order status transitions and immutable financial snapshot creation (preserving the existing OFG-01/OFG-02 evidence contracts).
2. Fulfillment fallback removal after all callers use the Core port.
3. Buyer-contact decryption/disclosure boundary review; keep cryptographic key access and PII audit requirements explicit rather than moving secrets into a generic domain module.
4. The marketing sub-capabilities documented above.

No route was changed in this audit pass; this entry records verified ownership boundaries and a safe migration sequence.


## Implemented Core analytics slice — 2026-12-17

The 30-day marketing analytics summary is now a Core-lifecycle-owned capability:

- `src/core/rinovyx-marketing-analytics-capability.ts` owns the deterministic metric validation, basis-point ratios, average-order-value calculation and bounded findings. It is local-only and performs no database access or business mutation.
- `src/server.ts` constructs and registers the capability with the same Core Engine; its dependency is the existing `rinovyx-marketing-growth` readiness module.
- `src/api/rinovyx-app.ts` and `src/api/rinovyx-authenticated-router.ts` inject the narrow port into the analytics HTTP adapter.
- `src/api/rinovyx-analytics-agent-router.ts` retains trusted-principal extraction, tenant membership/permission enforcement, aggregate reads, transaction scope and audit. It fails closed with 503 before database access if the Core port is absent; the calculation itself is delegated to the capability.
- `test/core/rinovyx-marketing-analytics-capability.test.ts` covers pre-start/post-stop denial, valid calculations and invalid/inconsistent aggregates. The API test covers fail-closed composition and the existing tenant-isolation/read-only behavior.

The code head `7a247de3adc8910fb1c2768f4542f38770f35f6b` passed all non-macOS checks in CI run #10444; its macOS job was cancelled when the documentation refresh triggered a newer run. CI run #10446 on documentation head `3a5cfcacebca3ce9086978dfb576e4e882ac5196` passed all nine jobs, including macOS Node 24. The subsequent documentation-only head `806979b699001157058e6189444edec6a6fbcda0` also passed all nine jobs in CI run #10447. No failures were reported.


## Implemented Core recovery slice — 2026-12-17

The acquisition follow-up suggestion is now part of the single Smart Marketing Agent's Core-owned capability set:

- `src/core/rinovyx-marketing-recovery-capability.ts` wraps the existing deterministic recovery rules behind a lifecycle-gated `RinovyxMarketingRecoveryCapabilityPort`. It depends on `rinovyx-marketing-growth` and returns the same conservative plan with seller approval required, `taskCreated: false`, and `messageSent: false`.
- `src/server.ts` constructs/registers the recovery module and injects its port through `src/api/rinovyx-app.ts` and `src/api/rinovyx-authenticated-router.ts`.
- `src/api/rinovyx-follow-up-router.ts` continues to own authentication, tenant authorization, evidence reads and security audit. It delegates suggestion generation to Core and fails closed with HTTP 503 before database access when the capability is missing.
- `test/core/rinovyx-marketing-recovery-capability.test.ts` covers pre-start/post-stop denial and domain validation. The API tests cover missing-port fail-closed behavior, authenticated validation, tenant isolation, and the no-task/no-message boundary.

CI run #10463 on code head `82fc3e381bc77ff399f0cbee5b62a5f452565f84` passed all non-macOS checks; its macOS job was cancelled when the architecture-document refresh triggered the next run. CI run #10465 on the resulting documentation head `eb5d317d1ef4d048b0fe400d00db67ec39ce7beb` passed all nine jobs, including macOS Node 24, both Node 22 full suites, Node 24 checks, PostgreSQL RLS, historical migration upgrade, Keycloak/BFF integration and dependency audit.


## Implemented Core seller profile and storefront lifecycle slice — 2026-12-17

The existing seller-store Core lifecycle now owns the remaining profile update and storefront state operations:

- `updateProfile` accepts a closed typed field allow-list, derives tenant identity from the live authorized transaction, rejects duplicate/unsupported fields, and keeps currency code plus minor-unit precision atomic.
- `readStorefront`, `configureStorefront`, `publishStorefront`, and `unpublishStorefront` now run behind the same Core lifecycle gate and use the transaction-bound tenant context. Publication eligibility checks (valid slug, draft state, currency, accepted commission-policy version, at least one active product, and classified product categories) execute inside Core.
- The HTTP adapter continues to enforce authenticated principal, tenant permissions, request validation, transaction scope, uniqueness-conflict mapping and explicit audit writes. Core does not own HTTP identity or permission decisions and performs no external side effects.
- Missing/stopped seller-store capability is mapped to HTTP 503. Legacy direct-SQL fallback paths remain only for compatibility compositions; the production server passes the Core-owned port.
- Core tests cover pre-start/post-stop denial, tenant-bound profile updates, field validation, storefront publication gates and state changes. API tests verify profile update and all storefront lifecycle routes delegate through the injected Core port and retain explicit audit events.

The next high-risk boundary is order status/financial snapshot transition and seller payment-receipt attestation. Keep the immutable finance evidence and the existing direct-settlement model intact while moving one typed operation at a time; do not introduce platform custody of buyer funds or automated finance-review behavior.


## Implemented Core seller payment-receipt attestation slice — 2026-12-17

The immutable seller-reported payment receipt write now has a dedicated lifecycle-gated Core capability:

- The capability derives tenant identity from the live authorized transaction, locks the tenant-scoped order, and accepts only confirmed or fulfilled orders.
- Idempotency and one-receipt-per-order conflict behavior are preserved. Replays return the original evidence; key reuse or a second receipt returns a conflict.
- The append-only receipt insert carries the order's financial snapshot identity and calculation version. Database constraints/triggers remain authoritative for matching the complete order amount and currency, and the immutable evidence table remains insert-only.
- The API adapter retains order.payment.receipt.record authorization, strict idempotency-key validation, response mapping and the explicit audit event for a newly inserted receipt. Replays do not create duplicate audit events.
- The flow remains seller attestation only: buyer funds move directly to the seller; RINOVYX does not receive, verify, hold or reconcile buyer funds and does not recreate the retired 24-hour review queue.
- Core tests cover lifecycle gating, tenant-bound order lookup, replay, conflict, non-payable order rejection and append-only behavior. API tests verify Core delegation and audit behavior.

The next boundary is order confirmation and immutable financial snapshot creation. Keep inventory reservation, storefront subtotal-only compatibility, OFG-02 evidence ordering, and the database's before-confirmation guard intact while moving that transaction as one typed Core operation.
