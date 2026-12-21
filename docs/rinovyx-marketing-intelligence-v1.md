# RINOVYX Marketing Intelligence — V1 Upgrade

## Product-development principle: build the professional core before market proof

RINOVYX follows a deliberate three-phase sequence:

1. **Phase 1 — Complete the professional core.** Finish the engineering foundation to a serious, production-minded standard before market validation. This is not permission to ship a toy, superficial demo, fragile prototype, or merely minimal implementation.
2. **Phase 2 — Prove it in the market.** Use the completed V1 core with the planned pilot cohort (initially 10 stores), observe real seller workflows and buyer behavior, and measure adoption, reliability, usefulness, and commercial outcomes.
3. **Phase 3 — Global-scale evolution.** Only after market evidence supports it, expand toward advanced/global capabilities and select or procure infrastructure based on measured workloads and validated needs.

### What “professional core” means

Phase 1 must deliver a genuinely engineered, modular, maintainable and testable foundation, including:

- Clear domain boundaries and modular architecture; no monolithic prompt or tightly coupled agent implementation.
- A central orchestration/runtime layer with one Rina marketing persona, strategy, evidence validation, content generation, analytics, memory interfaces, evaluation, and policy enforcement. The seller and buyer assistants retain separate responsibilities; neither is an alternate marketing voice.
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

- Evidence-led strategy selection by seller-provided category, channel, and optional declared seller goal (awareness, consideration, or purchase intent), validated at the API boundary. Recommended metrics are explicitly marked `requires_instrumentation` so a strategy suggestion cannot be mistaken for an already measured capability.
- Category-specific product evidence checklist, including child products; missing facts are surfaced instead of invented.
- Explicit draft-only creative recommendations and low-confidence hypotheses.
- Funnel aggregation for five explicitly supplied event types: storefront visit, product view, purchase inquiry, completed order, and refund; with per-variant breakdowns, bounded identifiers, duplicate suppression, prototype-safe maps, and explicitly labeled event-volume ratios (not user-level conversion rates).
- Experiment comparison is deliberately restricted to exactly two predeclared variants; multi-arm comparisons are rejected rather than applying an uncorrected multiple-comparison test.
- The existing read-only `/marketing/agent/performance` endpoint now combines tenant-scoped campaign, lead, customer, and order records with campaign-link growth events from migrations 058/059. It reports landing views, pseudonymous unique visitors, signup-completion events, and growth order events for campaign links within each campaign's active date window. Monetary order values continue to come only from the order table.
- Experiment decision support with minimum sample size and relative-uplift gates. A winner is only a candidate and always requires owner review.
- Strategy object is returned by the local marketing orchestrator for both local fallback and LLM-generated copy.

### Architecture boundaries and provider portability

- The implementation reuses the repository's generic `CoreModule` / `ModuleRegistry` lifecycle foundation where module lifecycle is needed and the existing `RinovyxAgentOperationGateway` capability policy for marketing operations; it does not introduce a second module registry or parallel agent runtime.
- `RinovyxMarketingLanguageProvider` is the provider-neutral port. The OpenAI-compatible implementation is an adapter composed at the API boundary; the deterministic marketing engine and central orchestrator depend on the port rather than provider-specific HTTP details.
- The provider port requires a durable usage guard. The orchestrator does not invoke an injected provider when the guard is absent, and the adapter independently fails closed if configuration or reservation is unavailable.
- Reservation replay is protected by tenant + operation + idempotency key and request fingerprint. Dispatch is claimed exactly once. Settlement replay is idempotent only when token counts, provider request ID, and evidence hash match the recorded observation; conflicting evidence is rejected.
- The shared core's module lifecycle, policy execution, event bus, and protected-operation abstractions remain the system-level foundation. Marketing-specific strategy and persona code stay in the marketing domain; no duplicate generic runtime is being created.
### Important limitations

- The five-event per-variant helper remains a pure calculation over caller-supplied events. The live growth subsystem currently records only landing, signup-completed, and order-completed events; it does not yet provide product-view, purchase-inquiry, refund, or per-variant events. The live campaign report therefore exposes only the event types that actually exist and does not fabricate the missing funnel stages.
- Event source labels are descriptive metadata, not proof of marketing causality.
- The experiment helper uses a minimum sample, practical-uplift threshold, and an approximate two-proportion z-test. It is not a full sequential-testing or multiple-comparison framework. Exactly two predeclared variants are supported; it must not autonomously replace a live campaign.
- The repository's canonical AI usage primitives are reused; no competing marketing-only budget counter was added. Migration 095 now adds a durable PostgreSQL reservation ledger, append-only usage/cost evidence, tenant isolation, atomic budget-window admission, per-tenant concurrency limits, idempotency/fingerprint checks, one-time dispatch claims, settlement from provider-reported token usage, and explicit UNKNOWN_OUTCOME / RECONCILIATION_REQUIRED states. The model adapter requires this durable guard before dispatch and fails closed when admission is unavailable. The budget policy is seeded disabled, no provider/pricing/quota is configured, and no external model call is enabled. Ambiguous outcomes remain reserved for later reconciliation; an automated provider-reconciliation worker and operator recovery workflow are still outstanding.
- Strategy evidence checks are deterministic string checks over supplied facts; they do not prove the seller's claims are true. Funnel ratios are ratios of event counts only; repeated events can make them exceed 100%, and they must not be presented as unique-visitor conversion rates.
- No customer PII is needed for these functions. Persist only pseudonymous campaign/variant/event IDs and aggregate counters, with a retention policy, if/when an event pipeline is implemented.

## Seller-panel API contract

### Draft generation

- Method and route: `POST /marketing/agent/draft?tenantId=<tenant>`.
- Required JSON fields: `productId` (UUID) and `channel` (`instagram`, `website`, `referral`, or `offline`).
- Optional JSON fields: `character` (`hanieh` for all new clients; legacy `hana`, `hamid`, `rina`, and `ario` selectors resolve to Haniyeh only for compatibility) and `sellerGoal` (`awareness`, `consideration`, or `purchase_intent`).
- The caller must be authenticated and hold `marketing.manage` in the selected tenant. The product must belong to that tenant, be active, not archived, and not out of stock.
- The response contains `draft`: canonical persona identity, three draft variants, CTA and official destination, missing information, safety review, readiness score, campaign brief, and deterministic marketing intelligence. The recommended metric is marked `requires_instrumentation`.
- A stable `Idempotency-Key` header is needed for any provider-assisted attempt. If it is absent, the request safely returns a local draft without attempting external model usage. Even with the key, provider usage requires both the explicit runtime enable flag and a successful durable budget reservation.
- The endpoint never publishes content, sends a message, or modifies a campaign.

### Campaign performance

- Method and route: `GET /marketing/agent/performance?tenantId=<tenant>`.
- Requires authenticated tenant membership and `marketing.read`.
- Returns tenant-scoped campaign, lead, customer, order, and available campaign-link event aggregates. It is read-only and reports limitations rather than inferring missing events or paid revenue.

This contract is the integration boundary for the seller-panel owner. The marketing implementation does not modify seller-panel-owned UI or data-entry flows.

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

- The marketing draft API reads tenant-authorized product context inside a short transaction, closes it before orchestration or network work, and writes the successful-operation audit in a second short authorized transaction.
- Migration 095 adds a PostgreSQL-backed AI usage ledger with append-only evidence, tenant-scoped RLS, atomic reservation against daily/monthly budget windows, per-tenant active-reservation limits, idempotency-key/fingerprint conflict protection, and one-time dispatch claims.
- The language-model adapter now requires the durable reservation guard, validates the configured provider/model against the reserved policy, enforces reserved token ceilings, bounds provider response bodies to 64 KiB, records provider-reported input/output usage, settles the reservation before accepting generated copy, and retains ambiguous attempts as UNKNOWN_OUTCOME. Settlement replay requires exact evidence equality. Reservation and dispatch require marketing.manage; settlement, unknown-outcome marking, and pre-dispatch release use marketing.read so accounting can complete during merchant suspension while preserving membership and tenant RLS.
- The budget policy remains disabled by default. No provider, pricing schedule, numeric quota, API credential, paid subscription, GPU, or server has been selected or activated. Missing idempotency, disabled/exhausted policy, missing guard, or policy mismatch prevents external dispatch.
- Recorded provider token counts come from the provider response; monetary usage is calculated from the versioned price schedule stored with the reservation. It is not a provider invoice or bank-settlement reconciliation.
- The focused marketing quality workflow now includes both ledger repository tests and migration-policy tests. On the verified commit, TypeScript checking passed and 89 focused tests passed; the live-provider benchmark is intentionally skipped because no provider has been approved or configured.
- The migration was applied in PostgreSQL historical-upgrade verification from the 36-migration baseline to 91 current migrations; the second migration run was a no-op. PostgreSQL RLS integration and Browser E2E passed on that verification commit. A later source review caught and corrected a malformed settlement evidence-hash predicate before this increment is considered complete; the corrected migration must pass the latest PostgreSQL historical-upgrade job.
- Phase 1 remains open. Outstanding work includes a bounded, auditable operator recovery/reconciliation path for ambiguous provider outcomes, broader integration coverage for the full agent core and data-event gaps, completion of all required CI matrix jobs on the latest head, and final scoped security/reliability review. Do not enable a provider, merge, or deploy without the required explicit approval.


## Five-pillar world-class quality bar for the V1 marketing agent

The five capabilities below are the product's core competitive system. "World-class" is an engineering target, not a marketing claim. Each pillar must meet explicit acceptance gates, be independently testable, and work together through versioned contracts. V1 keeps a narrow operating scope while demanding deep quality inside that scope.

### 1. Product understanding — evidence-grounded product intelligence

The agent must build a structured, tenant-scoped understanding of each product from seller-provided data and approved system facts. It must distinguish:
- verified product facts and their source;
- seller claims that have not been independently verified;
- missing, ambiguous, stale, and contradictory information;
- derived interpretations and their confidence;
- prohibited or high-risk claims that require suppression or clarification.

Required behavior:
- Normalize Persian and Arabic character variants, numerals, units, whitespace, and common product terminology without destroying the original seller wording.
- Use category-specific schemas and evidence checklists; do not infer a category or product attribute as fact from a name alone.
- Detect contradictions (including conflicting dimensions, materials, variants, age guidance, ingredients, and availability) and ask for clarification instead of choosing arbitrarily.
- Preserve provenance and freshness for every fact used in generated content. Price, inventory, order, payment, commission, and refund facts must always come from authoritative application data, never model inference.
- Treat images and free text as untrusted evidence. Do not claim visual verification unless a supported image-analysis capability actually ran and returned structured evidence.
- Minimize retained data, enforce tenant boundaries, and avoid constructing sensitive customer profiles.

Acceptance gates:
- A versioned Persian product-understanding benchmark covers all supported V1 categories, spelling/number/unit variants, missing fields, contradictions, adversarial seller instructions, and out-of-scope categories.
- Every generated factual product claim can be traced to an input fact or authoritative system field; unsupported claims are blocked or explicitly marked for review.
- Contradictory or insufficient evidence produces a clarification state, never a fabricated resolution.
- Category coverage and error rates are reported separately; unsupported categories fail closed to a generic, low-confidence path.

### 2. Marketing intelligence — strategy selection and controlled experimentation

The agent must reason from the seller's declared goal, product evidence, channel constraints, campaign history, and available measurement. It must produce an actionable brief rather than generic tips.

Required behavior:
- Separate awareness, consideration, and purchase-intent objectives, with a matching audience hypothesis, message angle, creative format, call to action, and measurable primary metric.
- Explain why a strategy was selected, what assumptions it depends on, and what evidence would change the recommendation.
- Generate bounded, testable hypotheses and design only experiments supported by available instrumentation and sufficient sample size.
- Distinguish observed facts, estimates, hypotheses, and recommendations in both API output and user-facing explanations.
- Never promise sales, infer causality from event counts, or declare an experiment winner without valid data, adequate sample size, and a documented statistical method.
- Keep publishing and campaign mutation draft-only in V1; the seller remains in control.

Acceptance gates:
- A versioned strategy benchmark evaluates relevance, evidence use, objective alignment, channel fit, actionability, and safety across realistic Iranian small-business scenarios.
- Repeated runs with the same deterministic inputs produce stable strategy decisions.
- Experiments reject malformed, contaminated, underpowered, or non-comparable data and expose limitations.
- Every recommendation includes a reason, confidence/uncertainty, required evidence, and a measurable next step.

### 3. Professional content generation — Persian quality with factual integrity

The agent must create useful, natural, channel-aware content that a small seller can actually publish after review. Fluency alone is not sufficient.

Required behavior:
- Produce distinct content angles, not superficial paraphrases; each variant must have a clear purpose and differ meaningfully in hook, structure, and information emphasis.
- Match channel format, length, reading level, audience intent, and call to action while preserving the approved brand voice of Haniyeh.
- Keep the exact required opening phrase "سلام دوست عزیزم" in marketing copy where the product's configured copy policy requires it.
- Use readable Persian typography, consistent نیم‌فاصله, correct Persian numerals where appropriate, natural phrasing, and no awkward machine-translated constructions.
- Use only provenance-backed product facts and authoritative commercial fields. Never invent discounts, scarcity, reviews, guarantees, medical outcomes, certifications, authenticity, delivery promises, or customer experiences.
- Return structured content with claim-to-evidence references, quality findings, and safe fallback behavior; do not silently repair a risky claim into another unsupported claim.

Acceptance gates:
- A blinded Persian evaluation set is scored by independent evaluators for naturalness, clarity, usefulness, distinctiveness, brand voice, channel fit, and factual accuracy.
- Factual accuracy and safety are hard gates; high fluency cannot compensate for a fabricated claim.
- Regression tests cover adversarial prompts, prompt injection, contact/link leakage, financial-field tampering, prohibited claims, and malformed provider output.
- Provider-assisted generation must pass the same deterministic post-generation validators as local generation.

### 4. Performance analytics — trustworthy measurement and decision support

The agent must turn available events into honest operational insight, not decorative dashboards or unsupported attribution.

Required behavior:
- Use canonical campaign, growth-link, order, refund, and tenant-isolated data sources; do not create a parallel analytics truth.
- Define event contracts, identity scope, deduplication, event time, source, campaign, variant, and late-arrival handling.
- Separate event counts, unique entities, funnel rates, revenue, refunds, and attribution confidence. Never label event-count ratios as user conversion rates.
- Reconcile marketing events with authoritative orders and financial records; an event alone is not proof of payment or revenue.
- Surface missing instrumentation, data-quality warnings, cohort/sample limitations, and the exact time window behind each conclusion.
- Offer prioritized next actions with expected measurement and uncertainty, while leaving irreversible campaign or financial actions under explicit human control.

Acceptance gates:
- Integration tests verify tenant isolation, campaign isolation, deduplication, late/out-of-order events, refunds, duplicate orders, invalid timestamps, and reconciliation mismatches.
- Metric definitions are versioned and documented; reports are reproducible for the same source snapshot.
- No unsupported attribution or revenue claim is emitted when source evidence is absent.
- The UI/API clearly distinguishes measured data from estimates and hypotheses.

### 5. Controlled learning — evidence-based improvement without unsafe self-modification

"Learning" in V1 means a governed improvement loop, not an autonomous model that rewrites its own policies or silently trains on customer data.

Required behavior:
- Capture privacy-minimized quality feedback, seller edits/acceptance signals where available, campaign outcomes with provenance, and explicit evaluation labels.
- Separate per-request context from durable learning data; do not retain raw personal/customer data or sensitive seller content as a default.
- Maintain versioned prompt/policy/strategy/evaluation artifacts and a reproducible dataset lineage.
- Evaluate proposed changes offline against frozen regression and adversarial suites before release.
- Use champion/challenger comparisons and rollbackable releases; no online self-modification, automatic policy relaxation, or unreviewed deployment.
- Prevent feedback poisoning, tenant leakage, duplicate feedback inflation, and learning from unverified or low-quality outcomes.

Acceptance gates:
- Every learning record has provenance, consent/purpose basis where applicable, retention policy, tenant boundary, and quality status.
- A candidate change cannot be promoted unless it passes factuality, safety, Persian quality, regression, and cost-control gates.
- Changes are versioned, auditable, reproducible, and reversible.
- When reliable feedback is insufficient, the system explicitly reports "not enough evidence to learn" rather than manufacturing a lesson.

### End-to-end operating loop

The five pillars must operate as one governed cycle:

1. Understand the product and build a provenance-backed evidence record.
2. Select a goal-aligned strategy and state its assumptions.
3. Generate differentiated Persian content and validate every factual claim.
4. Measure only instrumented outcomes and reconcile commercial facts against authoritative records.
5. Convert qualified feedback into offline evaluation evidence; promote improvements only through versioned tests and controlled release.

### Release gates and scorecard

No single aggregate score may hide a critical failure. Report each pillar separately and keep factuality, security, privacy, tenant isolation, and financial integrity as non-negotiable gates.

The release scorecard must include:
- Product understanding: category coverage, evidence traceability, contradiction detection precision/recall, unsupported-claim rate.
- Marketing intelligence: objective alignment, strategy relevance, hypothesis testability, experiment validity.
- Content: Persian evaluator scores, factual-claim support rate, variant distinctiveness, policy violation rate.
- Analytics: event completeness, deduplication correctness, reconciliation accuracy, metric reproducibility.
- Controlled learning: feedback provenance completeness, offline regression pass rate, rollback verification, poisoning resistance.
- Operations: p50/p95 latency, timeout/fallback rate, resource use, provider failure handling, and cost per completed task where measurable.

Critical safety, privacy, tenant-isolation, factuality, and accounting defects block release regardless of average score. Benchmarks must be versioned, representative of the V1 seller population, and independently reviewed; passing internal tests alone is not a claim of global leadership.
