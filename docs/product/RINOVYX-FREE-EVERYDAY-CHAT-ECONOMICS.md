# RINOVYX Free Everyday Chat — Economics and Delivery Decision

**Status:** Proposed implementation contract; no provider, paid inference, customer-data transfer, or production activation authorized.
**Applies to:** Ario and Rina companion conversations.

## 1. Product decision

RINOVYX should aim to provide a free-to-customer everyday text-chat experience with no visible per-message charge and no routine daily message counter. The intended experience is conversational continuity, not a metered chatbot.

This is an experience objective, not a promise of technically unlimited compute. Abuse prevention, service availability, and emergency cost controls remain necessary. If exceptional conditions require degraded service, the product must communicate that honestly rather than pretending the model is responding normally.

## 2. Important OpenAI distinction

ChatGPT Free currently describes everyday text messages as unlimited subject to safeguards against abuse. This is a first-party ChatGPT product entitlement and operating model. It does **not** grant RINOVYX free API inference, access to ChatGPT's consumer capacity, or permission to proxy a user's ChatGPT account. OpenAI API usage is billed separately according to model and token rates.

RINOVYX must not depend on ChatGPT consumer accounts, browser sessions, shared credentials, or undocumented access paths. Provider selection must use an authorized API or a properly licensed self-hosted model.

References:
- https://help.openai.com/en/articles/9275245-chatgpt-free-tier-faq
- https://developers.openai.com/api/docs/pricing

The internal funding mix behind ChatGPT Free is not a public cost-reuse mechanism and must not be assumed to transfer to RINOVYX.

## 3. Customer experience contract

- Everyday text conversation is free to the customer during the pilot and intended general release, subject to published fair-use and safety terms.
- Do not charge per message or force a purchase to continue an ordinary conversation.
- Do not display routine token counts, model names, or internal routing decisions.
- Do not promise infinite use or guaranteed uninterrupted availability.
- Separate expensive capabilities (voice, image generation, web research, file processing, proactive outbound delivery) from ordinary text chat; they require separate product and cost decisions.
- Keep Ario and Rina's distinct character contracts stable regardless of model routing.

## 4. Cost-control architecture

### 4.1 Multi-tier inference routing

1. **No-model path:** deterministic product facts, account/help information, known FAQs, and simple actions use verified application data or safe templates where this gives a correct answer.
2. **Efficient conversational model:** ordinary small talk, greetings, light games, and routine everyday questions use a capable low-cost model selected through Persian-language evaluation.
3. **Higher-capability escalation:** use a stronger model only when the turn requires complex reasoning, long-context synthesis, or a safety-sensitive response that benefits from it.
4. **Safe fallback:** on provider outage, rate-limit, or timeout, give a transparent short fallback and preserve the user's message for retry only where safe; never fabricate a completed model response.

Routing must not downgrade sensitive conversations into an incapable model merely to save money.

### 4.2 Reduce tokens without reducing character quality

- Keep immutable character instructions concise and versioned.
- Send only the relevant recent turns plus a compact conversation summary.
- Make long-term memory opt-in, inspectable, editable, and deletable.
- Avoid repeatedly sending catalog or policy data that can be retrieved deterministically.
- Use provider prompt caching where available and verified.
- Set output-length defaults appropriate to the user's request; do not make every answer unnecessarily long.

### 4.3 Fair use and abuse safeguards

- Apply adaptive account-level and infrastructure-level protections against automation, scraping, spam, credential abuse, and denial-of-service patterns.
- Prefer throttling suspicious traffic and protecting shared capacity over imposing a small fixed daily quota on ordinary customers.
- Do not punish a customer for long but legitimate conversations.
- Do not use guilt, sales pressure, or deceptive countdowns to curtail use.
- Publish a plain-language fair-use policy before public launch.

### 4.4 Financial guardrails

- Record token usage, model, latency, provider outcome, and estimated cost per turn without logging raw sensitive conversation content by default.
- Provide aggregate cost dashboards by day, cohort, character, and model.
- Configure owner-approved budget alerts and a hard emergency spend ceiling.
- On reaching an emergency ceiling, fail over to an approved lower-cost route or a transparent temporary fallback; never silently create unbounded spend.
- Model pilot, expected, high-usage, and abuse scenarios before opening access.
- Do not activate paid provider traffic until the owner approves the selected provider, budget, data terms, and rollout cohort.

## 5. Evaluation gates

Before selecting a production route, run the same Persian test suite against candidate hosted and self-hosted models:
- natural colloquial Persian and response quality;
- Ario/Rina voice separation over multi-turn sessions;
- factuality and instruction-following;
- prompt-injection resistance and sensitive-topic safety;
- latency, concurrency, uptime, rate limits, and outage behavior;
- data retention, training use, residency, security, and contract terms;
- measured cost per 1,000 turns and monthly projections at several usage levels.

The cheapest model is not automatically acceptable. The highest-priced model is not automatically best.

## 6. Phased delivery

**Phase A — no external inference:** implement provider-neutral orchestration contracts, routing policy, usage accounting interfaces, abuse safeguards, observability schemas, and deterministic fallbacks. No customer data leaves RINOVYX.

**Phase B — controlled evaluation:** use synthetic or explicitly approved test data to benchmark candidate providers. No production customer traffic.

**Phase C — limited pilot:** only after separate approval of provider, credentials, data handling, budget, and cohort. Start with a small invited group and review real quality and cost.

**Phase D — wider free-chat availability:** expand only when reliability, privacy, safety, and unit economics meet owner-approved thresholds.

## 7. Explicit non-goals

This design does not:
- reproduce or borrow ChatGPT Free's internal infrastructure or economics;
- provide free OpenAI API usage;
- use shared ChatGPT accounts, browser automation, or consumer-session proxying;
- promise literally unlimited compute;
- authorize purchasing a provider, creating credentials, transmitting customer data, enabling paid usage, changing production infrastructure, migrating databases, or deploying;
- automatically enable proactive messages, voice, image generation, or persistent memory.

## 8. Acceptance criteria

- Ordinary text chat has no per-message charge and no routine visible daily quota.
- Model routing is provider-neutral and testable.
- Ordinary turns use the efficient route; escalation has explicit, testable criteria.
- Customer conversation context is minimized and memory remains opt-in.
- Abuse controls distinguish suspicious automation from normal high engagement as far as practical.
- Usage and cost can be attributed to model and cohort without default raw-content logging.
- Budget alerts, emergency ceiling, and graceful fallback are tested.
- Ario and Rina remain distinct and safe across all approved routes.
- No paid or external provider is activated without the separate approvals listed above.
