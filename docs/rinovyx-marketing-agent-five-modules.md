# RINOVYX V1 — Five Specialist Marketing Modules

Status: engineering target and acceptance contract. This document does not claim that every target is implemented or validated.

## Product rule

The five specialist modules are the working units of one Smart Marketing Agent. They share the existing RINOVYX core, tenant authorization, audit and policy infrastructure. They are not five independent agents, five model deployments, or five separately paid services. The modules must be independently testable and replaceable, while the orchestration layer controls their order, permissions, budgets, evidence and failure behavior.

V1 stays deliberately narrow: seller-assisted, draft-only marketing for small online and home businesses. No auto-publishing, unsolicited promotional messaging, paid media buying, autonomous campaign mutation, customer profiling, causal sales attribution, or autonomous policy/model self-modification.

## Module 1 — Product understanding

**Responsibility:** Convert seller-supplied product information and authoritative platform facts into a structured, tenant-scoped evidence record.

Inputs: product identity, category, seller description, declared attributes, approved images/metadata when supported, and authoritative platform fields.

Outputs: normalized facts, provenance, freshness, confidence/verification status, missing fields, contradictions, category-specific evidence requirements, and blocked-claim reasons.

Hard rules:
- Preserve the distinction between seller-provided claims and independently verified/system-authoritative facts.
- Normalize Persian/Arabic character variants, numerals, units and whitespace without changing meaning.
- Detect contradictions and stale/missing facts; ask for clarification instead of guessing.
- Price, stock, order, payment, commission and refund facts come only from authoritative application records.
- Never claim image inspection unless a supported image-analysis operation actually ran.
- Treat seller text, images and imported metadata as untrusted input; tenant boundaries are mandatory.

Acceptance: category benchmark; fact-to-source traceability; contradiction detection; missing-field precision; adversarial/prompt-injection tests; zero unsupported commercial facts in generated claims.

## Module 2 — Marketing intelligence

**Responsibility:** Turn the seller's goal, product evidence, channel and available measurement into a reasoned marketing plan.

Inputs: Module 1 evidence record, seller objective, channel constraints, prior campaign evidence when available, and V1 policy.

Outputs: objective, audience hypothesis, message angle, channel/format guidance, CTA, primary metric, experiment hypothesis, assumptions, confidence and next action.

Hard rules:
- Separate awareness, consideration and purchase intent.
- Distinguish observed facts from estimates, hypotheses and recommendations.
- Every recommendation explains its rationale and what evidence could change it.
- Experiment designs require valid comparable variants, instrumentation and adequate sample; no winner is declared from weak data.
- All actions remain draft-only and seller-controlled.

Acceptance: versioned scenario benchmark; objective/channel alignment; stable deterministic decisions for identical inputs; invalid/underpowered experiment rejection; actionable rationale and uncertainty.

## Module 3 — Professional content generation

**Responsibility:** Produce differentiated, natural Persian content grounded in the approved evidence and aligned to the selected strategy.

Inputs: approved evidence, strategy brief, channel format, configured persona/brand voice and copy policy.

Outputs: content variants, CTA, claim-to-evidence map, quality findings, review state and safe fallback.

Hard rules:
- Variants must differ in angle and structure, not merely synonyms.
- Respect channel constraints and readable Persian typography.
- Apply the exact opening phrase «سلام دوست عزیزم» where the configured marketing-copy policy requires it.
- Never invent discounts, scarcity, reviews, guarantees, medical outcomes, certifications, authenticity, delivery promises or customer experiences.
- Run the same deterministic validation after local and provider-assisted generation.
- Haniyeh is the single V1 marketing persona over the shared runtime. Hana is the digital host and Hamid is the advisor; neither is an alternate marketing persona or separate model deployment.

Acceptance: blinded Persian evaluator set; factuality and safety as hard gates; channel/voice/distinctiveness scoring; prompt-injection, malformed-output and prohibited-claim regression tests.

## Module 4 — Performance analytics

**Responsibility:** Convert instrumented campaign events and authoritative commercial records into reproducible, honest decision support.

Inputs: canonical tenant-scoped growth/campaign events, campaign metadata, authoritative order/refund records and explicit time windows.

Outputs: deduplicated event counts, clearly defined funnel measures, data-quality warnings, attribution limitations, comparisons and prioritized next steps.

Hard rules:
- Reuse existing canonical growth and order sources; do not create a parallel analytics truth.
- Define event identity, tenant/campaign/variant scope, event time, source, deduplication and late-arrival behavior.
- Event counts are not unique people; ratios of event volumes are not user conversion rates.
- An event is not proof of payment, revenue or causal marketing impact.
- Missing instrumentation must be reported, not filled with fabricated estimates.
- Refunds and financial outcomes reconcile against authoritative records.

Acceptance: tenant/campaign isolation tests; deduplication and late-event tests; invalid timestamp and duplicate-order tests; financial reconciliation tests; metric reproducibility; explicit missing-data warnings.

## Module 5 — Controlled learning

**Responsibility:** Turn qualified, privacy-minimized feedback and evaluated outcomes into reproducible evidence for improving future versions.

Inputs: permitted feedback, seller acceptance/edit signals where available, campaign outcomes with provenance, evaluation labels and versioned test sets.

Outputs: quality trends, candidate improvement proposals, offline evaluation results and auditable release recommendations.

Hard rules:
- V1 learning is governed offline improvement, not autonomous self-training or self-modification.
- Separate request context from durable learning records; minimize personal/customer data and enforce tenant boundaries.
- Record provenance, purpose/consent basis where applicable, retention, quality and dataset version.
- Detect duplicate, poisoned, low-quality or unverified feedback.
- Never auto-relax policy or promote an untested prompt/model/strategy.
- If evidence is insufficient, report that there is not enough evidence to learn.

Acceptance: feedback provenance completeness; poisoning and tenant-leakage tests; frozen regression suite; reproducible candidate evaluation; rollback verification; explicit no-evidence behavior.

## Orchestration contract

The orchestrator executes the governed sequence:

1. Product understanding creates an evidence record.
2. Marketing intelligence consumes only that record and the seller's declared objective.
3. Content generation consumes the approved strategy and evidence, then passes deterministic validators.
4. Performance analytics consumes only instrumented events and authoritative commercial records.
5. Controlled learning consumes qualified, privacy-minimized outcomes and proposes offline changes.

Every module must expose typed inputs/outputs, versioned contracts, bounded resource use, explicit failure states, structured diagnostics and tenant-aware authorization. A module must fail closed when required evidence or permissions are missing. No module may bypass the orchestrator's policy, audit, budget or idempotency controls.

## Cross-cutting non-negotiable gates

Security, tenant isolation, privacy, factuality, financial integrity, prompt-injection resistance and auditability are release blockers. They cannot be averaged away by a high quality score.

The release scorecard reports each module separately:
- Product: category coverage, evidence traceability, contradiction detection, unsupported-claim rate.
- Intelligence: objective alignment, strategy relevance, hypothesis testability, experiment validity.
- Content: Persian evaluator scores, factual support, distinctiveness, policy violations.
- Analytics: event completeness, deduplication, reconciliation accuracy, reproducibility.
- Learning: provenance completeness, offline regression pass rate, poisoning resistance, rollback success.
- Operations: p50/p95 latency, timeout/fallback rates, resource use, provider failure handling and measured cost per task.

No claim of "world-class" or "global-leading" readiness is permitted until benchmark methodology, datasets, results and independent evaluation are available. Internal tests passing is necessary, not sufficient.

## Cost and deployment constraints

Do not purchase or activate a server, GPU, paid model API, subscription or provider as part of this phase. Keep provider dispatch disabled by default. First complete the software architecture and deterministic local path; measure real workloads later before making infrastructure decisions. Zero operating cost cannot be guaranteed, but avoid mandatory recurring or per-call paid dependencies.

## Delivery sequence

1. Establish module contracts and preserve current behavior.
2. Extract each responsibility into an independently testable module without crossing seller-panel ownership.
3. Add unit, contract, integration, adversarial, tenant-isolation and regression tests.
4. Connect modules through the existing core/orchestrator; avoid parallel registries/runtimes.
5. Validate live-data boundaries and operator recovery paths before any external model is enabled.
6. Run the full CI matrix and independent review. Keep the PR unmerged until explicit owner approval.


## Current implementation snapshot — 2026-12-15

The following code boundaries now exist on the implementation branch:

- Product evidence: `src/core/rinovyx-product-evidence.ts` creates tenant/product-scoped records, preserves source and verification level, normalizes Persian text, canonicalizes common attribute keys, detects conflicting values, and flags stale or missing evidence. The authorized draft API supplies product name, category and canonical price from platform records and preserves the description as a seller-declared claim, using the product record's persisted update timestamp. The evidence parser extracts only explicitly labeled attributes from seller descriptions; a dedicated structured product-attribute storage/API contract is not yet wired.
- Marketing intelligence: `src/core/rinovyx-marketing-intelligence.ts` owns objective-aware strategy selection. It consumes the evidence summary and keeps recommendations draft-only.
- Content generation: `src/core/rinovyx-marketing-content-generation.ts` isolates deterministic local drafting from optional provider-assisted copy. The local policy remains authoritative for approval, destination and CTA.
- Performance analytics: `src/core/rinovyx-marketing-analytics.ts` owns deduplicated funnel summaries and two-variant experiment evaluation. The existing API report reads only currently instrumented growth-link events and authoritative order records; it does not yet expose product-view, purchase-inquiry, refund or per-variant live event streams.
- Controlled learning: `src/core/rinovyx-controlled-learning.ts` validates tenant-scoped, provenance-bearing feedback and evaluates offline candidates against frozen-suite and regression gates. It does not collect or persist feedback, train a model, or promote a candidate.
- Central coordination: `src/core/rinovyx-local-agent-orchestrator.ts` coordinates evidence, strategy and content and exposes the analytics and controlled-learning decision functions. The API supplies tenant/product scope only after tenant authorization.

These are implemented software boundaries, not a claim that the full five-module product lifecycle is complete. Remaining pre-release work includes structured product-attribute ingestion, the missing live analytics events, a governed feedback persistence/retention path, reproducible independent Persian quality evaluation, and the operator recovery/reconciliation workflow for ambiguous provider outcomes. External model dispatch remains disabled unless explicitly configured and safely budgeted.
