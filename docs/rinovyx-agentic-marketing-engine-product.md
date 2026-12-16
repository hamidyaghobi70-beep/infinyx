# RINOVYX Agentic Marketing Engine — Product Architecture

Status: reusable core contracts, five-module orchestration, and a tenant-scoped PostgreSQL operation ledger are implemented in the feature branch. Production route wiring, external interfaces and public launch gates remain open.

## Product
One provider-neutral, multi-tenant agentic marketing engine. RINOVYX is the first-party tenant and reference customer; external businesses can later use the same engine through authenticated dashboard and API products. The engine is owned by RINOVYX; customers receive scoped service access, not source code or access to other tenants.

## Shared engine capabilities
- Product evidence with provenance and versioned vertical packs.
- Goal- and channel-aware marketing strategy.
- Persian-first content drafting with deterministic claim and safety validation.
- Performance analytics and experiment evaluation over authorized event data.
- Controlled offline learning evaluation; no automatic model promotion.
- Central orchestration, policy enforcement and conservative failure handling.
- Versioned tenant operation quotas with serialized daily/monthly admission, idempotent replay, provider-token reservation, settlement and reconciliation.

## Five-module execution
`RinovyxLocalAgentOrchestrator.runCompleteMarketingCycle` coordinates product evidence, strategy, content, funnel analytics/experiment evaluation and controlled-learning review in one tenant scope. Analytics events and learning feedback must already be loaded through an authenticated tenant-authorized persistence boundary. The cycle drafts and evaluates; it does not publish, message customers or promote a learning candidate.

## Agentic application boundary
`src/core/rinovyx-agentic-marketing-engine.ts` defines the shared product boundary. It validates tenant/subject scope, rejects non-JSON/cyclic/oversized request data, authorizes before quota reservation, requires an atomic durable dispatch claim, and requires result persistence plus usage settlement before returning output. Replays return the stored result without redispatch; unresolved replays remain pending reconciliation. The PostgreSQL adapter is `src/agent/postgres-rinovyx-agentic-engine-ledger.ts`; it invokes short-lived tenant transactions so model/network work never holds a database transaction open. Its transaction runner is bound to the authenticated tenant authorization boundary (`runAuthorizedTenantOperation` / `withTenantTransaction`), never to a caller-supplied tenant ID alone. Reservation and dispatch re-check `marketing.manage`; completion, replay lookup and ambiguity recording use `marketing.read` so accounting can finish if a merchant is suspended after dispatch. Migration 096 provides SECURITY DEFINER state transitions, RLS, unique idempotency constraints, and append-only lifecycle events. Migration 097 adds versioned per-tenant daily/monthly operation allowances (initial policy: 20 operations/day and 300/month), serializes admission on the tenant policy row, and does not charge idempotent replays. Missing or disabled policies fail closed. These operation allowances are distinct from the optional provider-token spend guard. The `/marketing/agent/draft` HTTP route now runs through this engine and requires an `Idempotency-Key` header.

## Vertical packs
`src/core/rinovyx-business-profile.ts` provides versioned Persian and canonical English industry labels, required evidence and prohibited inferences. Unknown categories fail closed to a general pack. Packs are policy data, not separate autonomous agents.

## Interfaces to build
1. First-party integration: RINOVYX invokes the same application boundary as external tenants.
2. External dashboard: business profile, products, campaigns, drafts and performance reports.
3. Versioned external API: scoped API-key credential lifecycle foundation exists (one-time secret display, SHA-256 digest storage, owner-only management, expiry, rotation, revocation and last-use tracking); public API routing, per-key rate limits and service-principal authorization remain to be built.
4. Enterprise offering: later isolated deployment or dedicated data boundary under contract.

## Revenue model (not activated)
- Limited free tier or trial with hard quotas.
- Monthly subscription with included operations/seats/channels.
- Prepaid usage or overage after measured unit economics.
- Enterprise license, support and isolated deployment.
- Outcome-linked fee only when attribution, refunds and dispute handling are contractually and technically reliable.

Pricing must follow measured cost per operation, support burden and gross margin. Do not promise unlimited AI usage while provider cost is variable.

## Security invariants
- All persisted business data, events, usage, result cache and idempotency records are tenant-scoped.
- Tenant identity comes from authenticated server context, not a caller-controlled request body.
- Authorization and validation precede quota reservation; quota reservation and an atomic dispatch claim precede execution.
- Durable idempotency is scoped to tenant, operation, key and canonical request fingerprint.
- No cross-tenant retrieval, training, analytics or cache reuse.
- Provider credentials stay server-side; callers cannot supply arbitrary provider URLs or headers.
- External execution is draft-only by default. Publishing, outbound messaging, payments and refunds need separate permissions and policy gates.
- Ambiguous outcomes are marked unknown and reconciled; they are never silently retried or refunded.
- Customer data is excluded from shared model training by default.

## Current implementation boundary
The first-party marketing draft route is wired through the application engine, five-module orchestrator, durable operation/result replay adapter and append-only lifecycle evidence. There is not yet a separate public external-customer API, external tenant dashboard, API-key management UI, subscription billing or external customer onboarding. Migration 098 and `src/security/rinovyx-agentic-api-keys.ts` provide the scoped credential lifecycle primitives; the key credential resolves only to a tenant-scoped service credential, never an end-user `AuthenticatedPrincipal`. A public API gateway must map each allowed scope to a narrow tenant operation and must not elevate the credential into a user session. The current quota policy is a conservative internal free-tier default, not an approved commercial plan; policy administration and customer-facing quota visibility remain future work. The existing PostgreSQL AI-provider usage ledger protects optional model-provider calls; it is not automatically a complete commercial billing ledger for the entire product.

`src/core/rinovyx-growth-engine.ts` remains the separate referral/attribution subsystem and is not overwritten.

## Public launch gates
- PostgreSQL tenant isolation/RLS for every customer-owned table and result cache.
- Production wiring of the PostgreSQL ledger through authenticated tenant transactions; atomic concurrent idempotency, dispatch claims, cached result replay and conflict detection must pass live PostgreSQL tests.
- Live PostgreSQL quota-concurrency and replay tests, provider usage reconciliation and commercial billing ledger.
- Public API gateway, per-key rate limits, scoped service-principal authorization, and end-to-end authentication tests for the credential lifecycle.
- Abuse controls, rate limits, audit trail, data retention and deletion workflows.
- Persian content quality, factuality, adversarial and prompt-injection suites.
- Measured per-operation cost, support cost and sustainable gross margin.
- External security review and incident/recovery runbooks.
- No external tenant access until these gates pass.
