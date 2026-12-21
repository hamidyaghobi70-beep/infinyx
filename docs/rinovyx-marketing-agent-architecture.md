# RINOVYX Smart Marketing Agent — Architecture and Design

**Canonical V1 identity: Rina (رینا).** This document follows the founder-approved current V1 model dated 2026-12-20 and the canonical decision register. Older references to Haniyeh are historical and do not define the active V1 agent.

## Component topology

```text
Seller product facts + selected channel
                  |
                  v
        Central Marketing Engine
 normalize -> assess completeness -> screen claims
 choose channel strategy -> prepare local draft
                  |
        blocked / needs_input?
             |          |
            yes         no
             |          v
       safe local     Rina persona
       result             |
                          v
                  Optional Provider Port
               (disabled unless explicitly approved)
                          |
                          v
                Strict Output Validator
        schema / Persian / grounding / angles / safety
                          |
               valid? ----+---- invalid/timeout
                 |                    |
                yes                   v
                 |              Local fallback
                 v
           Seller-reviewed draft
```

## Component contracts

### A. Central Marketing Engine

Implementation: `src/core/rinovyx-marketing-engine.ts`.

Owns:
- canonical input normalization and bounded field handling;
- completeness and risk checks;
- conservative claim screening;
- channel-specific campaign brief and message strategy;
- audience hypotheses explicitly labeled as hypotheses;
- trusted storefront destination and locally generated CTA;
- readiness heuristic, quality checks, and recommended next actions;
- deterministic local draft and safe fallback.

The engine owns factuality, policy gates, strategy and orchestration. Persona policy supplies presentation style only; it cannot alter product facts, policy gates, routing, CTA, destination or commercial rules.

### B. Rina Marketing Persona

Implementation: `src/core/rinovyx-rina-marketing-agent.ts`.

Identity: Rina (رینا), the single seller-facing V1 Smart Marketing Agent. She turns verified seller/product information into clear, natural, share-ready Persian drafts. She does not invent product facts, benefits, discounts, scarcity, reviews, guarantees or outcomes.

The active persona resolver is `src/core/rinovyx-marketing-persona.ts`; all legacy marketing selectors resolve to Rina. The old Haniyeh module is retained only as a compatibility alias to the Rina policy and is not a second persona or agent.

### C. Other assistant boundaries

RINOVYX V1 has three required assistants with separate responsibilities: seller assistant, buyer assistant and Rina marketing assistant. Rina is not a replacement for either the seller or buyer assistant. No parallel marketing persona is exposed in V1.

### D. Provider Adapter

Implementation: `src/core/rinovyx-marketing-language-model.ts`.

The provider is optional and replaceable. It drafts copy only and is not authoritative for price, inventory, buyer identity, orders, payments, commission, refunds or permissions. Provider output is untrusted until local validation passes. The deterministic local engine remains available without an external AI provider.

### E. Orchestrator

Implementation: `src/core/rinovyx-local-agent-orchestrator.ts`.

Runs the engine first. A blocked or incomplete result does not call a model. An approved result may be sent to a configured provider only when the required usage guard and explicit configuration are present. Invalid output, timeout, transport failure or disabled provider returns the local draft. Trusted CTA and destination fields are preserved from the engine.

## Data minimization

Never send to a language model:
- seller/store display name or storefront URL;
- buyer/customer records or contact details;
- order, payment, bank, settlement, commission or refund data;
- credentials, tenant identifiers or internal authorization context.

Only synthetic data is permitted for external provider screening until provider routing, retention, privacy terms and spending limits are reviewed.

## Output quality and acceptance

A response is accepted only when:
- exact opening «سلام دوست عزیزم» is present on every customer-facing text;
- Persian is natural and materially Persian, not merely an Arabic-script output;
- the product is grounded in seller-supplied product facts;
- numeric claims are grounded in source facts;
- the primary caption is identical to the first validated variant, avoiding an unchecked fourth copy;
- all three versions are meaningfully distinct;
- the three versions match their required semantic roles in order: documented fact, help with evaluation/selection, pre-purchase transparency;
- unsafe claims, unsupported promotions, fake social proof, direct contacts and external links are absent;
- no unsupported RINOVYX brand claim leaks into customer-facing copy.

The deterministic validator is a safety gate, not a human-quality judge. Naturalness, persuasion, channel fit, voice consistency and semantic role quality require a blinded evaluator rubric and human adjudication. Passing typecheck or unit tests does not establish market effectiveness.

## V1 funnel and measurement

The supported V1 workflow is draft-first:
1. Seller supplies accurate product facts.
2. Engine identifies missing or unsafe information.
3. Rina creates a channel-appropriate draft.
4. Seller reviews and shares the official RINOVYX storefront/product destination through supported sharing entry points.
5. The business measures qualified storefront visits, product-detail engagement, purchase inquiries, initiated orders, completed orders, cancellations/refunds and channel/referral source where instrumentation exists.

Do not claim that a view caused a purchase without defensible attribution. Do not equate generated drafts, impressions or clicks with buyers or revenue. The current agent does not autonomously publish posts, send promotional messages, launch paid ads or independently locate customers.

## Failure behavior

- Missing or unsafe input: block or request input; do not call the provider.
- Provider disabled/unavailable/over budget/timed out: return deterministic local draft.
- Malformed, repetitive, ungrounded, unsafe or semantically misaligned provider output: discard it and return local fallback.
- Missing trusted destination: do not fabricate a URL or CTA.
- Financial, legal, security and irreversible actions remain outside the marketing agent and retain their required authorization controls.

## Completion gates

The architecture is not considered production-ready until:
- TypeScript and focused tests pass on the final PR head;
- full CI and browser E2E pass on the final PR head;
- Rina has distinct marketing behavior tests, not only prompt-string tests;
- local fallback, incomplete-input, prompt-injection and safety regressions pass;
- the synthetic live-model corpus is evaluated against the rubric with zero hard failures;
- provider privacy/retention/routing/spend limits are verified;
- funnel instrumentation needed to assess actual business outcomes is available or explicitly documented as unavailable.

No merge, deployment, provider activation or release is implied by this document.
