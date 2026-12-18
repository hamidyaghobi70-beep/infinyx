# RINOVYX Marketing Agent — Zero AI Spend Policy (V0.1)

Status: ACTIVE IMPLEMENTATION CONSTRAINT
Scope: RINOVYX V0.1 marketing agent only
Owner: Founder

## Non-negotiable budget rule

The marketing agent must incur **zero external AI-model/API spend** in V0.1. No paid LLM endpoint, token-based API, model subscription, metered inference service, or automatically enabled provider may be called by the application.

This is a zero-AI-spend constraint. It is not a claim that hosting, database, domain, storage, or connectivity have no cost; those are tracked separately under the platform operating budget.

## Allowed execution

- Deterministic local TypeScript rules, scoring, validation, and templates.
- Reusable content structures and approved prompt-free copy patterns.
- Local calculations and campaign attribution from RINOVYX's own records.
- A model running locally only if it can be operated on already-approved existing infrastructure with no incremental compute, licensing, storage, or service charge. It must remain disabled unless its zero-incremental-cost status is demonstrated and separately approved.
- Any enabled V1 inference endpoint must be loopback-only (`localhost`, `127.0.0.1`, or `::1`). Remote HTTPS endpoints are not considered zero-cost merely because they are private or use an OpenAI-compatible API.

## Prohibited in V0.1

- External AI APIs or token-metered inference.
- Paid/free-trial endpoints that can convert to charges or require a payment method.
- Silent provider fallback, auto-provisioning, or credential activation.
- Sending store, customer, lead, order, or personal data to an external model.
- Any workflow that can incur a charge without explicit Founder approval.

## Engineering requirements

1. The production marketing route uses the deterministic local generator only.
2. No provider credentials or model API keys are required by the marketing agent.
3. No model provider is configured or activated by default.
4. Unit and integration tests must prove that marketing planning works without network/model access.
5. Provider-related code must not be reachable from the production marketing route in V0.1.
6. Any future proposal to add model inference must include a measured zero-incremental-cost proof, privacy review, and separate Founder approval before implementation or activation.

## V0.1 capability statement

The implemented agent is currently a local-first marketing content-drafting and campaign-reporting assistant. It can create structured content drafts from store/product facts and report outcomes already recorded in RINOVYX. It does not yet autonomously discover or contact prospects, ingest social-platform leads, create agent-originated customer records, or execute customer follow-up. Do not market the current endpoint as an autonomous acquisition agent. The intended distinction between seller-owned and RINOVYX-agent acquisition, including contact mediation and trusted provenance requirements, is specified in `docs/architecture/RINOVYX-ACQUISITION-PROVENANCE-AND-CONTACT-MEDIATION-ADR-001.md`. Until that end-to-end path is implemented, unknown/public-storefront provenance remains private and public checkout stays disabled. The implementation must not be described as using an external generative AI model in this release.

## Verification checklist

- [ ] No external model/API call exists in the marketing request path.
- [ ] No model credentials are required.
- [ ] Marketing plan tests pass with network access unavailable.
- [ ] CI passes on the exact PR head.
- [ ] Any future model path remains out of production routing unless separately approved.
