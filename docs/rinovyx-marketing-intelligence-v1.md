# RINOVYX Marketing Intelligence — V1 Upgrade

## Product-development principle: build the professional core before market proof

RINOVYX follows a deliberate three-phase sequence:

1. **Phase 1 — Complete the professional core.** Finish the engineering foundation to a serious, production-minded standard before market validation. This is not permission to ship a toy, superficial demo, fragile prototype, or merely minimal implementation.
2. **Phase 2 — Prove it in the market.** Use the completed V1 core with the planned pilot cohort (initially 10 stores), observe real seller workflows and buyer behavior, and measure adoption, reliability, usefulness, and commercial outcomes.
3. **Phase 3 — Global-scale evolution.** Only after market evidence supports it, expand toward advanced/global capabilities and select or procure infrastructure based on measured workloads and validated needs.

### What “professional core” means

Phase 1 must deliver a genuinely engineered, modular, maintainable and testable foundation, including:

- Clear domain boundaries and modular architecture; no monolithic prompt or tightly coupled agent implementation.
- A central orchestration/runtime layer with separately bounded character modules (Hana and Hamid), strategy, evidence validation, content generation, analytics, memory interfaces, evaluation, and policy enforcement.
- Provider- and infrastructure-neutral interfaces so models, inference runtimes, storage, and execution infrastructure can be replaced without rewriting business logic.
- Deterministic business rules as the source of truth for prices, inventory, orders, payments, commissions, refunds, and seller permissions; models may assist with drafts and analysis but must not invent or override these facts.
- Tenant isolation, authentication/authorization boundaries, input and output validation, prompt-injection defenses, privacy-aware data handling, auditability, and safe failure behavior.
- Durable AI usage admission, transactional budget reservation, settlement/reconciliation, idempotency, and fail-closed behavior before any paid or externally metered model invocation is enabled.
- Resilient local fallback and graceful degradation when a model/provider is unavailable; no hidden dependency on a paid provider.
- Meaningful automated tests: unit, integration, API, security, migration, regression, and browser coverage where applicable; measurable Persian quality evaluation.
- Operational observability, structured errors, bounded retries/timeouts, resource limits, and documented recovery behavior.
- Architecture decisions, threat boundaries, data contracts, acceptance criteria, known limitations, and runbooks documented in the repository.

“Professional” describes engineering quality and readiness of the core, not an unlimited V1 feature list. Phase 1 must not expand V1 into automatic social publishing, promotional messaging, paid acquisition, customer profiling, referral payout automation, unsupported causal attribution, or a full public SEO/search platform.

### Infrastructure and cost rule

Do not procure or commit to dedicated servers, GPUs, paid model APIs, subscriptions, or other new infrastructure merely to complete Phase 1. First make the software portable and provider-neutral, implement and test the interfaces and controls, and use existing/free resources where feasible. After the core is complete and its behavior can be measured, estimate actual CPU/GPU, memory, storage, throughput, latency, and operating-cost requirements. Infrastructure procurement is a later, evidence-based decision, not a prerequisite for architecture work.

This rule does not mean pretending that production compute or operations are universally free. It means avoiding premature spending and avoiding architectural dependence on recurring paid services.

### Phase gates and exit criteria

**Phase 1 exit gate — professional core complete**
- Architecture and module boundaries are documented and enforced.
- Critical business invariants, tenant isolation, security controls, privacy boundaries, and failure modes have automated coverage.
- AI usage/cost controls are durable and enforced before model invocation; provider use remains disabled until explicitly configured and approved.
- Quality, typecheck, focused tests, integration tests, and required full CI/browser checks pass.
- Known limitations and deferred V1 features are explicit; no critical unresolved issue is hidden by a green unit-test result.
- The system can run in a controlled pilot environment without requiring a premature infrastructure purchase.

**Phase 2 exit gate — market proof**
- Pilot stores actually onboard and use the product in real workflows.
- Adoption, repeat usage, seller satisfaction, operational reliability, content usefulness, and attributable commercial indicators are measured with honest definitions.
- Feedback and observed failure cases are recorded and prioritized.
- Claims of sales impact or attribution are made only when supported by the available evidence.

**Phase 3 entry gate — global evolution**
- Market evidence demonstrates which capabilities deserve investment.
- Scaling requirements are measured from observed workloads rather than guessed.
- Infrastructure and model choices are compared for total cost, privacy, portability, reliability, and performance.
- Advanced features are prioritized without compromising the validated core.

## Scope and implementation status

This increment adds deterministic, testable intelligence primitives without expanding V1 into automatic publishing, messaging, paid acquisition, customer profiling, referral payouts, or causal attribution.

### Integrated in this increment

- Evidence-led strategy selection by seller-provided category, channel, and declared seller goal.
- Category-specific product evidence checklist, including child products; missing facts are surfaced instead of invented.
- Explicit draft-only creative recommendations and low-confidence hypotheses.
- Funnel aggregation for five explicitly supplied event types: storefront visit, product view, purchase inquiry, completed order, and refund; with per-variant breakdowns, bounded identifiers, duplicate suppression, and prototype-safe maps.
- Experiment comparison is deliberately restricted to exactly two predeclared variants; multi-arm comparisons are rejected rather than applying an uncorrected multiple-comparison test.
- The existing read-only `/marketing/agent/performance` endpoint now combines tenant-scoped campaign, lead, customer, and order records with campaign-link growth events from migrations 058/059. It reports landing views, pseudonymous unique visitors, signup-completion events, and growth order events for campaign links within each campaign's active date window. Monetary order values continue to come only from the order table.
- Experiment decision support with minimum sample size and relative-uplift gates. A winner is only a candidate and always requires owner review.
- Strategy object is returned by the local marketing orchestrator for both local fallback and LLM-generated copy.

### Important limitations

- The five-event per-variant helper remains a pure calculation over caller-supplied events. The live growth subsystem currently records only landing, signup-completed, and order-completed events; it does not yet provide product-view, purchase-inquiry, refund, or per-variant events. The live campaign report therefore exposes only the event types that actually exist and does not fabricate the missing funnel stages.
- Event source labels are descriptive metadata, not proof of marketing causality.
- The experiment helper uses a minimum sample, practical-uplift threshold, and an approximate two-proportion z-test. It is not a full sequential-testing or multiple-comparison framework. Exactly two predeclared variants are supported; it must not autonomously replace a live campaign.
- The repository already contains exact BigInt AI cost arithmetic and a pure reservation lifecycle (`src/agent/ai-usage-cost.ts`, `src/agent/ai-usage-reservation.ts`). These are domain primitives, not durable storage. This increment deliberately does not add a competing marketing-only budget counter. The language-model adapter is not yet wired to a transactionally persisted reservation ledger or provider-reported usage reconciliation; production model calls must remain disabled until those controls are implemented.
- Strategy evidence checks are deterministic string checks over supplied facts; they do not prove the seller's claims are true.
- No customer PII is needed for these functions. Persist only pseudonymous campaign/variant/event IDs and aggregate counters, with a retention policy, if/when an event pipeline is implemented.

## Acceptance and rollout

1. Unit tests cover category evidence gaps, channel/goal strategy, event deduplication and invalid timestamps, per-variant aggregation, hostile identifier safety, exactly-two-arm experiment enforcement, minimum sample, and candidate-winner gating.
2. Run focused Vitest, typecheck, API boundary tests, and full CI on the feature PR.
3. Reuse the existing tenant-isolated growth-attribution and campaign records where their semantics match. Before adding any new production event types, define the source-of-truth mapping and add authenticated server-side event ingestion only for genuine gaps, with tenant isolation, event idempotency, rate limits, retention, and auditability.
4. Before enabling model calls in production, wire admission to a durable budget ledger and reconcile provider usage/cost after each request. Missing or stale budget state must fail closed.
5. Before calling a variant a winner, use a predeclared experiment window, consistent eligible-visit denominator, minimum sample, statistical uncertainty interval, and owner review.
6. Do not merge or deploy this increment without normal PR review and explicit release authorization.

## Explicit non-goals

No automatic social publishing, promotional messaging, ad spend, customer identity graph, view-to-sale causal claims, referral payout automation, or automatic campaign optimization is introduced by this work.


## Phase 1 engineering follow-up — 2026-12-15

- The marketing draft API now reads the tenant-authorized product context inside a short transaction, closes that transaction before orchestration or any model/network work, and writes the successful-operation audit in a second short authorized transaction. This prevents a slow or unavailable inference provider from holding a tenant database transaction open.
- Verification is required on the resulting commit through the repository CI and browser workflows; this change is not considered accepted until those checks finish successfully.
- Phase 1 remains open. In particular, the AI usage/cost primitives are still in-memory domain logic rather than a durable transactional ledger with atomic budget reservation, provider-attempt evidence, settlement/reconciliation, and UNKNOWN_OUTCOME recovery. The provider must remain disabled until that complete control path is implemented and tested. No provider, price schedule, or numeric quota is selected by this change.
