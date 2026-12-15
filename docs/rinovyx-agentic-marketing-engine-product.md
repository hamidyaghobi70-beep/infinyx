# RINOVYX Agentic Marketing Engine — Product Architecture

Status: core application boundary implemented; adapters and public launch gates remain open.

## Product
One provider-neutral, multi-tenant agentic marketing engine. RINOVYX is the first-party tenant and reference customer; external businesses can later use the same engine through authenticated dashboard and API products. The engine is owned by RINOVYX; customers receive scoped service access, not source code or access to other tenants.

## Shared engine capabilities
- Product evidence and versioned vertical packs.
- Strategy selection and experiment hypotheses.
- Persian-first content generation and claim validation.
- Analytics over authorized, attributable events.
- Controlled offline evaluation and versioned learning.
- Workflow orchestration, policy enforcement, recovery and observability.
- Tenant quotas, usage reservation, settlement and reconciliation.

## Interfaces to build
1. First-party integration: RINOVYX invokes the same application boundary as external tenants.
2. External dashboard: business profile, products, campaigns, drafts and performance reports.
3. Versioned external API: OAuth or scoped API keys, rate limits, idempotency, audit, rotation and revocation.
4. Enterprise offering: later isolated deployment or dedicated data boundary under contract.

## Revenue model (not activated)
- Limited free tier or trial with hard quotas.
- Monthly subscription with included operations/seats/channels.
- Prepaid usage or overage after measured unit economics.
- Enterprise license, support and isolated deployment.
- Outcome-linked fee only when attribution, refunds and dispute handling are contractually and technically reliable.

## Security invariants
- All persisted business data, events, usage and idempotency records are tenant-scoped.
- Tenant identity must come from authenticated server context, not a caller-controlled request body.
- Authorization and validation precede quota reservation; reservation precedes execution.
- Durable idempotency key is scoped to tenant, operation and request fingerprint.
- No cross-tenant retrieval, training, analytics or cache reuse.
- Provider credentials stay server-side; callers cannot supply arbitrary provider URLs or headers.
- External execution is draft-only by default. Publishing, outbound messaging, payments and refunds need separate permissions and policy gates.
- Ambiguous outcomes are marked unknown and reconciled; they are never silently retried or refunded.
- Customer data is excluded from shared model training by default.

## Implemented boundary
src/core/rinovyx-agentic-marketing-engine.ts provides a provider-neutral application boundary with injected authorization, input validation, durable usage ledger and operation executor. It currently permits only marketing_draft and performance_report operation types. It is not an HTTP API and does not implement external authentication, API key management, database persistence or payment collection.

src/core/rinovyx-business-profile.ts provides versioned vertical packs. Existing src/core/rinovyx-growth-engine.ts remains the separate referral/attribution subsystem and is not overwritten.

## Public launch gates
PostgreSQL tenant isolation/RLS; concurrent idempotency and cached replay; quota concurrency/reconciliation; API auth and key lifecycle; abuse/rate controls; audit and retention; quality/adversarial tests; measured per-operation cost and sustainable gross margin. No external tenant access before these gates pass.
