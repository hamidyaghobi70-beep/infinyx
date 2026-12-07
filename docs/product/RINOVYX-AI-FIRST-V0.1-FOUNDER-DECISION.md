# RINOVYX — AI-First V0.1 Founder Decision

- Decision owner: Founder
- Status: FOUNDER-DIRECTED PRODUCT REQUIREMENT — implementation and safety gates remain in force
- Product: RINOVYX
- Scope: V0.1 revenue-first pilot

## 1. Binding product decision

The first version of RINOVYX must be AI-first and operationally autonomous for routine sales work.

A store owner must not be expected to search for prospects, inspect profiles, qualify buyers, write routine sales replies, remember follow-ups, update lead records, or manually prepare routine sales reports. RINOVYX AI is responsible for those activities end to end.

The store owner supplies only essential business inputs during onboarding and when business facts change: product/catalog information, prices, stock/availability, delivery/return policies, service area, and business identity. The AI should infer and propose the target customer profile from the catalog and observed demand signals; it must not require the owner to perform prospect research.

This decision supersedes earlier V0.1 assumptions that made prospect discovery, routine replies, and follow-up primarily manual or draft-only seller tasks.

## 2. AI-owned V0.1 operating loop

1. **Understand the store:** ingest the approved catalog and store policies; build and continuously refine product/category/customer-intent representations.
2. **Find opportunities:** discover relevant prospects and buying-intent signals through approved, policy-compliant data sources. Run discovery on a schedule and on relevant events.
3. **Qualify:** deduplicate prospects, evaluate product fit, buying intent, freshness, geography/serviceability and confidence; suppress irrelevant, excluded, duplicate, or risky records.
4. **Engage:** where the channel, provider permissions, recipient context and applicable platform rules permit it, initiate or continue personalized sales conversations. Do not send unsolicited Instagram DMs or bypass Meta restrictions. For inbound conversations and otherwise authorized messaging, the AI handles routine replies without requiring the store owner to compose or approve each message.
5. **Recommend and convert:** retrieve current product facts, answer routine questions, recommend suitable products, explain approved policies, and guide the buyer to the store's authorized checkout/order process.
6. **Follow up:** schedule and perform permitted follow-ups automatically, respecting consent, channel windows, frequency caps, opt-outs and quiet hours.
7. **Maintain records:** create/update opportunity and customer records, conversation summaries, next actions, source attribution and order associations without asking the owner to do routine CRM entry.
8. **Learn and report:** measure qualified opportunities, response, conversion and attributable recorded orders; use outcomes to improve targeting and messaging. Do not claim revenue or payment where only an order record exists.

## 3. Autonomy policy

### Autonomous by default in V0.1

- Product/catalog understanding and customer-profile inference.
- Prospect discovery through approved sources.
- Deduplication, relevance scoring and prioritization.
- Routine responses to inbound customer questions using verified store facts.
- Product recommendations and approved offer explanations.
- Routine follow-up scheduling and delivery where explicitly permitted.
- Opportunity/customer record creation and updates.
- Conversation summaries, task tracking, attribution and operational reporting.

### Escalation-only actions

The AI must pause and request an authorized human decision only when the action is outside the approved policy or confidence boundary, including:
- Refunds, chargebacks, payment verification, commission settlement, transfers or other financial mutations.
- Changes to prices, discounts, stock commitments, delivery promises or store policies that have not been pre-authorized as machine-executable rules.
- Contractual, legal, regulated or unusually high-value commitments.
- Sensitive complaints, suspected fraud, safety concerns, identity ambiguity, or requests to disclose protected personal data.
- Any external communication for which the channel/provider does not grant the required permission.

Routine sales work must not be routed to the owner merely because it is performed by AI. Escalation is an exception path, not the normal workflow.

## 4. Instagram and external-channel constraints

- Use only official Meta APIs and other providers with documented authorization and approved scopes.
- Do not scrape Instagram, automate browser sessions, harvest private data, evade rate limits, or send unsolicited DMs.
- Separate prospect discovery permission from messaging permission. Discovering a public profile does not itself authorize contacting that person.
- The system must enforce provider-specific recipient eligibility, messaging windows, opt-out state, rate limits, retention and deletion requirements.
- If Instagram does not expose a requested discovery or contact action through an approved API, the system must not simulate access. It should use another approved source or mark that capability unavailable.
- The provider adapter remains disabled until the relevant Meta app, permissions, review and credentials are actually configured. A working internal engine is not evidence that Instagram integration is live.

## 5. Required technical architecture

- Provider-neutral discovery and messaging ports; no hard-coded dependence on one social platform.
- Tenant-scoped store profile, catalog, policies, prospects, conversations, customer records, follow-ups and order attribution.
- Deterministic policy checks before every external side effect; AI output alone never grants permission.
- Structured model outputs with schema validation, bounded context, confidence thresholds and safe fallback behavior.
- Idempotency, deduplication, retries with limits, deadlines, cancellation and per-tenant usage budgets.
- Audit trails for external actions and material state transitions, with sensitive data redacted.
- Per-tenant isolation and least-privilege provider credentials.
- AI provider outage must not corrupt records or block manual access to the store's own data.
- Low-cost deterministic code for routine tasks; call external AI only where semantic understanding or generation is needed.

## 6. Acceptance criteria for V0.1

A release candidate is not AI-first-ready unless tests and controlled staging evidence demonstrate that:

1. After initial store/catalog setup, the owner is not required to search for or manually qualify prospects.
2. Discovery, scoring, deduplication and record creation run automatically from approved sources.
3. Routine inbound customer conversations are handled by AI using only current, authorized store facts.
4. Routine permitted follow-ups are scheduled and executed without manual task entry.
5. Every outbound action is checked against provider permissions, recipient eligibility, consent, rate limits and opt-out state.
6. The AI cannot send an unsolicited Instagram DM or bypass platform restrictions.
7. Financial, legal and other explicitly protected actions are denied or escalated.
8. All records and actions remain tenant-isolated, auditable and attributable.
9. Provider/model outages fail safely and do not invent prospects, messages, orders or successful deliveries.
10. The owner can monitor outcomes and intervene, but does not have to operate the routine sales workflow.

## 7. Rollout and authorization boundaries

- Implement and test this requirement on an isolated feature branch and prepare a Draft PR.
- Do not merge, release, deploy, activate live agents, connect Meta or other external providers, provision paid resources, apply migrations to a live database, or process real customer data without the applicable separate approval.
- Do not send real customer messages during development or tests.
- A passing unit/CI suite does not establish provider approval, platform permission, production readiness or successful sales outcomes.
- The product requirement is approved by this Founder decision; production activation remains separately gated.

## 8. Current implementation evidence and known gaps

At the starting acquisition branch, the repository contains a provider-neutral acquisition engine, prospect scoring, deduplication, cancellation/deadline handling and tests. The default Instagram discovery adapter deliberately throws `DISCOVERY_PROVIDER_DISABLED`; the AI assessment adapter is deterministic/no-op. The engine only discovers and ranks prospects: it does not persist opportunities, send messages, follow accounts, create customer records, or execute follow-ups.

Therefore the existing code is a foundation, not a functioning autonomous customer-acquisition service. The next implementation increments must add authorized discovery adapters, model-backed qualification behind a bounded port, tenant-scoped persistence and scheduling, policy-gated conversation handling, outcome attribution and end-to-end tests. Instagram live discovery and messaging remain blocked until official provider authorization and configuration are complete.
