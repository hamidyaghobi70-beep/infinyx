# RINOVYX Smart Marketing Agent — Architecture and Design

This document describes the implemented V1 boundary and the required acceptance path. It supplements the binding decisions in `rinovyx-marketing-architecture-decisions.md`.

## Component topology

```text
Seller product facts + selected channel + selected character
                         |
                         v
              Central Marketing Engine
       normalize -> assess completeness -> screen claims
       choose channel strategy -> prepare local draft
                         |
              blocked / needs_input?
                  |             |
                 yes            no
                  |             v
             safe local     Persona Router
             result         /           \
                          Hana          Hamid
                            \           /
                             v         v
                       LLM Provider Port
                    (optional replaceable adapter)
                             |
                             v
                   Strict Output Validator
          schema / Persian / grounding / angles / safety
                             |
                  valid? ----+---- invalid/timeout
                    |                    |
                   yes                   v
                    |               Local fallback
                    v
             Merge trusted fields
          CTA / URL / commercial data stay local
                    |
                    v
          Draft + quality checks + funnel hypothesis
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

The engine is persona-neutral in responsibility. It may ask the persona policy for presentation style, but persona policy cannot alter product facts, policy gates, routing, CTA, destination, or commercial rules.

Compatibility: `src/core/rinovyx-marketing-agent.ts` re-exports the central engine for existing imports. New internal code should import the engine module directly.

### B. Hana Character Agent

Implementation: `src/core/rinovyx-hana-marketing-agent.ts`.

Identity: warm, kind, affectionate, friendly, and creative. Her voice should make product information approachable without inventing benefits or overstating facts. She uses natural warmth and gentle invitations rather than exaggerated praise.

### C. Hamid Character Agent

Implementation: `src/core/rinovyx-hamid-marketing-agent.ts`.

Identity: witty, intelligent, precise, and analytical. His voice should distinguish evidence from assumptions, clarify ambiguity, and use restrained humor only when it does not reduce clarity or factuality. Canonical persona IDs are `hana` and `hamid`; `rina` and `ario` are accepted only as backend compatibility aliases. Hana is the default persona.

### D. Provider Adapter

Implementation: `src/core/rinovyx-marketing-language-model.ts`.

The model is optional and replaceable. It drafts copy only. It is not authoritative for price, inventory, buyer identity, orders, payments, commission, refunds, or permissions. It receives a minimized product context and selected persona instructions. Provider output is untrusted until local validation passes.

### E. Orchestrator

Implementation: `src/core/rinovyx-local-agent-orchestrator.ts`.

Runs the engine first. A blocked or incomplete result does not call a model. An approved result may be sent to the configured provider. Invalid output, timeout, transport failure, or disabled provider returns the local draft. Trusted CTA and destination fields are preserved from the engine.

## Data minimization

Never send to a language model:
- seller/store display name or storefront URL;
- buyer/customer records or contact details;
- order, payment, bank, settlement, commission, or refund data;
- credentials, tenant identifiers, or internal authorization context.

Only synthetic data is permitted for external provider screening until provider routing, retention, privacy terms, and spending limits are reviewed.

## Output quality and acceptance

A response is accepted only when:
- exact opening «سلام دوست عزیزم» is present on every customer-facing text;
- Persian is natural and materially Persian, not merely an Arabic-script output;
- the product is grounded in seller-supplied product facts;
- numeric claims are grounded in source facts;
- the primary caption is identical to the first validated variant, avoiding an unchecked fourth copy;\n- all three versions are meaningfully distinct;
- the three versions match their required semantic roles in order: documented fact, help with evaluation/selection, pre-purchase transparency;
- unsafe claims, unsupported promotions, fake social proof, direct contacts, and external links are absent;
- no RINOVYX brand name leaks into customer-facing copy.

The deterministic validator is a safety gate, not a human-quality judge. Naturalness, persuasion, channel fit, voice consistency, and semantic role quality require a blinded evaluator rubric and human adjudication. Passing typecheck or unit tests does not establish market effectiveness.

## V1 funnel and measurement

The supported V1 workflow is draft-first:
1. Seller supplies accurate product facts.
2. Engine identifies missing or unsafe information.
3. Persona creates a channel-appropriate draft.
4. Seller can share the official RINOVYX storefront/product destination using supported share/QR/referral entry points where implemented.
5. The business should measure actual qualified storefront visits, product-detail engagement, purchase inquiries, initiated orders, completed orders, cancellations/refunds, and channel/referral source where instrumentation exists.

Do not claim that a view caused a purchase without defensible attribution. Do not equate generated drafts, impressions, or clicks with buyers or revenue. The current agent does not autonomously publish posts, send promotional messages, launch paid ads, or independently locate customers.

## Failure behavior

- Missing or unsafe input: block or request input; do not call the provider.
- Provider disabled/unavailable/over budget/timed out: return deterministic local draft.
- Malformed, repetitive, ungrounded, unsafe, or semantically misaligned provider output: discard it and return local fallback.
- Missing trusted destination: do not fabricate a URL or CTA.
- Financial, legal, security, and irreversible actions remain outside the character agents and retain their required authorization controls.

## Completion gates

The architecture is not considered production-ready until:
- TypeScript and focused tests pass on the final PR head;
- full CI and browser E2E pass on the final PR head;
- Hana and Hamid have distinct behavior tests, not only prompt-string tests;
- local fallback, incomplete-input, prompt-injection, and safety regressions pass;
- the synthetic live-model corpus is evaluated against the rubric with zero hard failures;
- provider privacy/retention/routing/spend limits are verified;
- funnel instrumentation needed to assess actual business outcomes is available or explicitly documented as unavailable.

No merge, deployment, provider activation, or release is implied by this document.
