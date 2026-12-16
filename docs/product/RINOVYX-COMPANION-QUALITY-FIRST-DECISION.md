# RINOVYX Companion — Quality-First Investment Decision

**Decision status:** Product-owner direction recorded; implementation and spending still require scoped execution approval.  
**Applies to:** Ario and Rina everyday companion experience.

## Decision

The product owner has explicitly removed near-zero cost as a hard constraint for this capability and is willing to fund it because of its expected customer-acquisition and retention value.

The engineering response is **quality-first, not price-first**. Do not select a weak model merely because it is cheap. Equally, do not assume the most expensive model is automatically best. Select through measured Persian-language performance and end-to-end experience tests.

## Evaluation requirements

Compare capable hosted models and suitable Iran-accessible providers, plus self-hosted options where realistic, using the same Persian test suite. Score:

1. Natural colloquial Persian, including regional phrasing and conversational nuance.
2. Stable distinction between Ario and Rina over long conversations.
3. Multi-turn coherence and appropriate use of conversation context.
4. Warmth without manipulative attachment, guilt, false intimacy, or claims of literal human emotion.
5. Safe handling of distress, self-harm disclosures, medical/legal questions, minors, and requests for secrecy.
6. Truthfulness, refusal quality, and resistance to prompt injection.
7. Latency, uptime, rate limits, concurrency, and graceful failure.
8. Data processing terms, retention, training use, security, and practical access from the target market.
9. Total cost at pilot, expected adoption, and high-usage scenarios.

## Product and architecture requirements

- Keep character identity, policy, memory, and conversation orchestration provider-neutral.
- Separate model inference from customer memory and proactive messaging.
- Do not send customer conversation data to a provider until data handling and contractual terms have been reviewed.
- Make memory explicit opt-in, inspectable, editable, and deletable.
- Keep proactive messages separately opt-in, rate-limited, quiet-hour aware, pausable, and unsubscribable.
- A customer's silence must never trigger escalating or guilt-based messages.
- Social check-ins must not be disguised advertisements; marketing consent is separate.
- Keep the product useful without purchase and measure trust and conversation quality, not only conversion.

## Pilot gates

Before a customer-facing pilot:
- Run a documented bake-off with a representative Persian conversation set.
- Include adversarial, sensitive, and long-context test cases.
- Conduct privacy/security review of the selected provider and data flow.
- Estimate monthly spend at realistic and stress usage; set an owner-approved operating budget and alert thresholds.
- Test character consistency, latency, outage fallback, deletion, opt-out, and message suppression.
- Obtain separate approval for provider credentials, paid usage, schema changes, and outbound delivery.

## What this decision does not authorize

This decision records willingness to invest; it does not authorize purchasing a service, creating credentials, sending customer data to an external model, activating paid usage, deploying to production, or sending messages. Those actions require a concrete implementation proposal and the necessary explicit approvals.
