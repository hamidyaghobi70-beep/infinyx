# RINOVYX Evolutionary Modular Architecture — ADR 001

- Status: Proposed implementation baseline; draft PR only.
- Date: 2026-12-13
- Product: RINOVYX
- Repository: `hamidyaghobi70-beep/infinyx`
- Decision scope: V0.1 foundations and the evolution path for later product versions.
- Deployment model: Modular Monolith. This ADR does not authorize microservices, new infrastructure, production activation, or paid providers.

## 1. Founder-level product intent

RINOVYX is not only a storefront builder. It provides each seller with a connected business capability:

1. A digital shop and seller workspace.
2. A product storefront that acts as the seller's public window.
3. An intelligent marketing agent that helps plan, create, track, and improve customer acquisition and sales.

The platform must be able to add future capabilities without replacing the stable product core. This is achieved through explicit domain ownership, stable contracts, replaceable adapters, controlled events, and compatibility rules—not by splitting the first release into microservices.

## 2. Architectural decision

Keep one deployable TypeScript application with independently owned logical modules. The Core Platform owns runtime lifecycle, configuration, shared security primitives, observability contracts, and approved cross-cutting facilities. Product modules own their business rules and data.

A module may expose only:
- A versioned public contract (commands, queries, events, and DTO schemas as appropriate).
- A composition function or adapter entry point owned by the application composition root.
- Explicit capability and health metadata where relevant.

A module must not import another module's private implementation, query another module's tables directly, or use another module's internal types as its public contract.

The composition root is the only place that wires implementations together. Transport, persistence, provider, and user-interface adapters remain outside domain policy.

## 3. Stable core versus replaceable capabilities

### Stable Core Platform

The core is intentionally small and changes only for cross-cutting needs:
- Process lifecycle and graceful shutdown.
- Validated configuration and secret handling.
- Authentication and tenant/security context propagation.
- Authorization and policy evaluation with default-deny behavior.
- Audit interfaces and safe structured observability.
- Request correlation, error normalization, and bounded rate limiting.
- Module registration, dependency validation, and application composition.
- Transaction and unit-of-work abstractions where already supported.

The core must not contain seller-specific marketing strategy, commission percentages, product category rules, image transformation logic, or storefront presentation policy.

### Product modules

| Module | Owns | Public capability examples |
| --- | --- | --- |
| Seller Workspace | Seller-facing workflows and preferences | seller profile, workspace status |
| Store & Catalog | Store identity, product records, inventory-facing catalog rules | publish product, update catalog |
| Storefront | Public product presentation and storefront availability | resolve storefront, read published catalog |
| Media & Product Images | Private image metadata, storage adapter, image lifecycle | upload/read image, image processing request |
| Customer & CRM | Tenant-owned customer and lead records | register lead, manage customer |
| Acquisition & Attribution | Trusted source evidence and attribution snapshots | issue/consume proof, attribute order |
| Marketing Agent | Marketing plans, content drafts, campaign strategy | plan campaign, draft content, recommend action |
| Campaign & Growth Analytics | Campaign lifecycle and measurable outcomes | activate internal tracking, report performance |
| Orders & Fulfillment | Order intent, order state, fulfillment evidence | submit order intent, update fulfillment |
| Commission & Settlement | Commission assessment, seller settlement, financial ledger | assess commission, request/record settlement |
| Subscription & Entitlements | Plans, limits, feature availability | evaluate entitlement, consume quota |
| Notifications & Messaging | Approved communication delivery | enqueue approved notification |

This table is a target ownership map, not a claim that every module is fully implemented or active in the default runtime. Existing code may currently group multiple capabilities in a router or service. Refactoring must preserve behavior and happen incrementally.

## 4. Contract-first module interaction

Allowed interaction patterns:

1. **Synchronous command/query:** use a module's exported application contract when the caller needs an immediate result. The caller supplies an authenticated actor and tenant context; the owning module revalidates authorization and input.
2. **Domain event:** publish a versioned event after the owning module's state transition has committed. Consumers react without reaching into the producer's database tables.
3. **Read model:** when cross-domain reporting requires joined information, build an explicitly owned projection with documented freshness and source-of-truth rules. Do not create ad hoc cross-module SQL from controllers.
4. **External adapter:** isolate social networks, payment providers, object storage, email/SMS, and future model providers behind ports. Provider-specific payloads and credentials must not leak into domain contracts.

Events must identify their schema version, event ID, occurred-at time, tenant scope where applicable, and causation/correlation identifiers. Events must not carry secrets, raw authentication tokens, unnecessary personal data, or unbounded payloads.

The current Core Engine event bus is process-local and non-durable. It may be used only for explicitly best-effort in-process coordination. Any workflow requiring guaranteed delivery, retry, replay, or cross-process execution must use a separately designed durable outbox/queue contract. Do not treat the current event bus as a durable integration mechanism.

## 5. Data ownership and transaction rules

- Each domain owns its write model and migration responsibility.
- A module's tables are private implementation details; other modules access them through its application contract or a reviewed read model.
- Tenant ID is derived from verified server-side identity/context, never trusted from an untrusted request body.
- Tenant isolation, row-level security, and authorization must be enforced at the persistence boundary as well as the API boundary.
- Cross-module state changes that must be atomic belong in one explicitly owned application use case and one reviewed database transaction. Do not simulate atomicity with unrelated writes.
- For asynchronous cross-module work, persist the state transition and outbox record atomically, then deliver idempotently.
- Financial records remain append-only where specified. New capabilities must not rewrite historical commission, settlement, or order evidence.
- Migrations must have unique ordered prefixes, explicit ownership, reversible/forward-recovery expectations, and exact-head upgrade tests. Concurrent branches must coordinate migration numbering before changing shared migration history.

## 6. Security, privacy, and autonomy boundaries

Every module must declare:
- Data classification and tenant ownership.
- Required actor roles/capabilities.
- Allowed read/write operations.
- Audit events for sensitive state transitions.
- Retention and deletion behavior for personal data.
- External side effects and whether human approval is required.

Default-deny is mandatory. Missing identity, tenant context, permission, consent, provenance, or provider configuration must fail closed.

The marketing agent may create internal plans, content drafts, recommendations, campaign tracking codes, and reports from authorized RINOVYX data. In V0.1 it must remain deterministic/local-first and incur zero external AI-model/API spend. It must not claim to autonomously discover or contact prospects until a real, reviewed channel integration exists.

Social publishing, outbound messages, ad spend, paid AI providers, payment movement, buyer-contact disclosure, and production data changes are separate privileged capabilities. They remain disabled until their contracts, safeguards, tests, and explicit Founder approval are in place.

## 7. Marketing Agent as an extensible capability

The Marketing Agent is a product module, not a privileged shortcut around the platform.

Its internal responsibilities should remain separable:
- Store/product understanding.
- Audience hypotheses and product suitability scoring.
- Campaign planning and content drafting.
- Content calendar and approval state.
- Campaign attribution integration.
- Outcome analysis and next-action recommendations.
- Future channel adapters (for example, social publishing or messaging), each independently permissioned and disabled by default.

The V0.1 deterministic generator is an implementation adapter behind the marketing application contract. A future local model or external provider may be considered only through a separately reviewed adapter, cost policy, privacy assessment, and Founder approval. Replacing the generator must not require rewriting campaign, attribution, seller, or order domains.

Marketing outcomes must be measured from trusted RINOVYX records. Do not report platform ad spend, external ROAS, payment confirmation, or profit unless those data sources are actually connected and verified.

## 8. Capability registry, entitlements, and feature rollout

A capability is not available merely because code exists. Availability is the intersection of:
- Module registered and healthy.
- Runtime configuration explicitly permits it.
- Actor authorization permits it.
- Store plan/entitlement permits it, where applicable.
- Required provider or infrastructure is configured and verified.
- Feature rollout/approval state permits it.

Represent these states separately: implemented, tested, configured, enabled, and production-approved. Never collapse them into a single boolean such as `ready`.

New capabilities should default to disabled when they introduce external side effects, costs, privacy exposure, or financial impact. Seller-visible quotas (including the existing free-plan active-product limit) belong to entitlement policy, not scattered UI checks.

## 9. API and user-interface boundaries

- HTTP routers are adapters: authenticate, validate, authorize, invoke application contracts, and map results to transport responses.
- Domain services must not depend on Express request/response objects, browser state, HTML, or provider SDKs.
- UI components call documented API contracts; they do not implement business policy or infer authorization from hidden controls.
- Keep Persian, English, and Arabic presentation concerns in the presentation layer. Domain contracts use stable identifiers and locale-neutral values.
- Seller workspace, public storefront, and future native/mobile clients must be able to evolve independently against compatible API contracts.

## 10. Compatibility and evolution rules

1. Prefer additive changes to public contracts.
2. Version a contract when semantics or compatibility cannot remain backward-compatible.
3. During migrations, use expand → migrate/backfill → verify → contract. Do not remove an old field or behavior before all supported consumers have moved.
4. Keep database schema changes backward-compatible with the previous application version during rollout where rolling deployment is intended.
5. Use idempotency keys for retried commands and external side effects.
6. Make background work bounded, observable, retry-safe, and tenant-scoped.
7. Add contract tests for producer/consumer compatibility and integration tests for tenant isolation.
8. Do not introduce a microservice solely to achieve modularity. Consider service extraction only when measured scaling, isolation, deployment cadence, reliability, or team ownership requires it and the operational cost is justified.

## 11. Integration with current parallel work

This ADR deliberately does not edit files owned by the active seller-panel or private-product-image work.

- Seller onboarding/dashboard work remains in its own PR and owns its current UI files.
- Private product-image metadata/storage work remains in its own PR and owns its current router, migration, tests, and storage contract.
- The later UI-to-image-upload connection must consume the media module's public API; it must not duplicate storage logic inside the seller panel.
- Trusted storefront attribution remains in its own PR and owns the proof/provenance implementation.
- Shared workflow files, PostgreSQL RLS integration tests, migration history, and shared routers require explicit coordination before any overlapping change.

This ADR is documentation-only. It does not merge, rebase, overwrite, or alter those branches.

## 12. Incremental implementation sequence

| Phase | Work | Exit evidence |
| --- | --- | --- |
| A — Baseline | Approve module ownership map; inventory current code against it | Ownership map and dependency audit |
| B — Contracts | Define application contracts for Store/Catalog, Media, Acquisition, Marketing, Orders, and Finance | Typed contracts and contract tests |
| C — Composition | Wire modules only through the composition root; remove new private cross-imports | Dependency-boundary checks |
| D — Reliability | Add durable outbox only for workflows that require guaranteed delivery | Retry/idempotency and failure-recovery tests |
| E — Growth | Add optional channel/provider adapters behind permissions and feature gates | Disabled-by-default and no-cost tests |
| F — Scale decision | Measure bottlenecks and operational ownership before any service extraction | Evidence-based ADR and cost/operations review |

Do not refactor all existing code in one pass. For each module, first document the current behavior, add a contract around it, test compatibility, then migrate one caller at a time.

## 13. Required architecture acceptance checks

- [ ] No new circular dependency between product modules.
- [ ] No new controller-to-controller or private-module imports.
- [ ] Every module has a named owner for its write model and migrations.
- [ ] Tenant and actor context are validated at every privileged boundary.
- [ ] Cross-module events are versioned and do not leak secrets or unnecessary PII.
- [ ] Durable workflows do not rely on the process-local Core Engine event bus.
- [ ] External providers are isolated behind adapters and disabled by default.
- [ ] Marketing V0.1 passes with no external model/network dependency and zero AI API spend.
- [ ] Existing commission, settlement, attribution, and buyer-contact invariants remain unchanged.
- [ ] Tests prove behavior on the exact candidate commit; docs alone do not prove implementation.
- [ ] No deployment, production migration, paid service, or external action is activated by this ADR.

## 14. Consequences

Positive:
- New product capabilities can be added behind contracts without replacing the Core Platform.
- Seller panel, storefront, marketing, media, and financial domains can evolve at different speeds.
- Provider replacement and future channel expansion do not leak into business rules.
- Security, tenant isolation, and cost controls remain explicit at module boundaries.

Trade-offs:
- Contracts, ownership, and compatibility tests require discipline and add some initial design work.
- The modular monolith still shares one runtime and deployment failure domain.
- Some current code may need gradual boundary cleanup; this ADR does not claim that all existing code already conforms.

## 15. Non-goals and approval boundary

This ADR does not authorize:
- Merge or release.
- Deployment or production database migration.
- New cloud resources, paid services, or external AI providers.
- Social publishing, messaging, ad spend, or payment execution.
- Changes to commercial rules, commission rates, seller plans, or privacy policy.
- Rewriting the Core Engine or converting the application to microservices.

Those decisions require separate implementation evidence and Founder approval.
