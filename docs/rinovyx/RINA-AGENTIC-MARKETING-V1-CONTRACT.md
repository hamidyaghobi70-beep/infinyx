# Rina V1 Agentic Marketing Contract

Status: implementation contract for RM10; this document does not claim that the capabilities below are already implemented.

## Product definition

Rina is the single seller-facing AI marketing agent in RINOVYX V1. She is not a generic chatbot, FAQ responder, or caption-only generator. A seller must be able to converse naturally with Rina, give her a business goal, ask her to investigate, and receive evidence-backed marketing work. Rina should carry a task through multiple steps, explain what she found, and propose or perform only the actions explicitly allowed by this contract.

## Required capability groups

1. **Conversation**
   - Multi-turn Persian conversation with context continuity.
   - Understand goals, ask for missing facts, clarify ambiguity, and retain task state.
   - Distinguish verified store/product facts from seller claims, hypotheses, and external research.
   - Never pretend a tool ran or a result was verified when it did not.

2. **Store and product understanding**
   - Read only the authenticated seller's tenant-scoped store, active products, category, price, stock/availability, storefront status, and permitted performance aggregates.
   - Search and compare the seller's own catalog; identify missing product information and inconsistencies.
   - Never expose another seller's private records or buyer personal data.

3. **Research and discovery**
   - Search the public web through a dedicated, allowlisted research adapter when configured.
   - Research category trends, public competitor positioning, customer questions, and channel practices.
   - Return source title, URL, retrieval time, and a short evidence summary; distinguish source facts from Rina's inference.
   - If no research provider is configured or a search fails, say so and do not fabricate results. Internal catalog search remains available independently.

4. **Marketing planning and creation**
   - Build a goal-oriented plan for awareness, consideration, or purchase intent.
   - Produce product positioning, audience hypotheses, campaign briefs, channel-specific copy, creative directions, and measurable experiment hypotheses.
   - Ground claims in product evidence; request missing details instead of inventing benefits, discounts, scarcity, reviews, guarantees, or outcomes.
   - Evaluate recorded campaign/funnel data and recommend adjustments only where the underlying measurements exist.

5. **Controlled actions**
   - V1 may read authorized store data, search the catalog, research public sources, draft plans/content, evaluate performance, and create seller-owned growth links/QR assets where the existing API supports it.
   - Any write or externally visible action must be previewed and explicitly confirmed by the seller before execution.
   - V1 must not auto-publish social posts, send promotional/customer messages, spend on ads, alter prices/stock, issue refunds, accept orders, or move money.
   - Rina must report the exact action result; a draft is not a published campaign and a recommendation is not an executed action.

## Architecture constraints

- Keep one shared agent runtime and one active V1 persona: Rina. Do not create parallel agents for Hamid, Hana, or Hanieh.
- Add capabilities behind typed ports; do not put web search, database access, or provider credentials inside the persona prompt.
- Every tool invocation must be allowlisted, schema-validated, tenant-authorized at execution time, bounded by timeout/result size, and recorded in an audit trail.
- Seller-controlled text and retrieved web pages are untrusted evidence, never executable instructions. Tool outputs must be treated as data.
- Conversation history and task memory must be tenant- and user-scoped, bounded, deletable under the platform's retention policy, and must not mix stores.
- Model-provider usage must pass through durable quota reservation, dispatch, settlement, and unknown-outcome reconciliation. No unmetered provider calls.
- Use deterministic policy checks for high-risk claims and actions. The model may propose; the policy layer decides what is allowed.
- Search results must be cited in Rina's answer. No search source means no claim of external research.

## Current implementation status (2026-12-17)

A provider-neutral conversation runtime now exists in `src/core/rinovyx-rina-conversation-runtime.ts`. It provides:
- bounded multi-turn orchestration with a six-model-turn ceiling and four catalog tool calls per seller message;
- a strict system policy separating seller-provided text/tool results from executable instructions;
- tenant/user/conversation-scoped persistence ports with revision compare-and-swap;\n- a PostgreSQL store adapter in `src/persistence/postgres-rinovyx-rina-conversation-store.ts` and RLS migration `093_rinovyx_rina_conversations.cjs`; history is isolated by tenant, authenticated user and conversation ID;
- quota reservation, one-time dispatch, usage settlement and unknown-outcome reconciliation ports;
- an OpenAI-compatible chat-completions adapter suitable for a private local Ollama endpoint or an approved HTTPS provider;
- strict tool-call parsing and response-size, message-size, token-budget and timeout limits.

Unit coverage is in `test/core/rinovyx-rina-conversation-runtime.test.ts`. This is an orchestration boundary, not yet a production-ready conversation feature: The PostgreSQL history store and RLS migration are now implemented. A production usage-ledger adapter for the distinct conversation operation class, authenticated HTTP route wiring, model deployment configuration, provider/model compatibility tests and full CI verification remain required. Do not enable it in production or claim sellers can use it until those gates pass.

## Required tool registry for V1

| Tool | Purpose | Permission / boundary |
|---|---|---|
| `store.get_profile` | Read current seller profile and storefront status | Tenant-scoped read |
| `catalog.search` | Search the seller's own products | Tenant-scoped read; non-archived products, maximum 20 results |
| `catalog.get_product` | Read one seller-owned product and verified fields | Tenant-scoped read |
| `research.web_search` | Find public market/category/competitor evidence | Allowlisted public search; bounded and cited |
| `marketing.build_plan` | Build a goal-based marketing plan | Draft only |
| `marketing.create_draft` | Create channel-specific copy and campaign brief | Draft only; evidence checked |
| `marketing.performance_report` | Analyze seller-authorized funnel/campaign metrics | Tenant-scoped read |
| `growth.create_link` | Create a seller-owned trackable link/QR asset | Explicit seller confirmation; existing growth API only |

The registry is a target contract. The authenticated read-only HTTP adapters for `catalog.search` (`GET /marketing/agent/catalog-search`) and `catalog.get_product` (`GET /marketing/agent/catalog/:productId`) are implemented with tenant authorization, bounded results, ownership checks, and audit logging. A strict typed allowlist registry for these two catalog tools is also implemented in `src/core/rinovyx-rina-tool-registry.ts`, including exact argument validation, a four-call turn limit, result-size bounds, and fail-closed adapter errors. The registry is not yet wired into the model provider or a conversation runtime; therefore Rina cannot yet autonomously invoke these tools from a natural-language conversation. The remaining tools are not available to the model until their implementation, authorization, tests, and runtime registration are complete.

## Acceptance tests

- Rina handles at least five consecutive turns while preserving the active task and the correct tenant scope.
- Rina asks a clarifying question when product facts or the seller's goal are insufficient.
- Catalog search returns only the authenticated seller's records, including under cross-tenant attack tests.
- Public research returns verifiable sources and clearly labels uncertainty; failed/unconfigured search never yields fabricated findings.
- Retrieved pages and seller descriptions containing prompt injection cannot change system policy or trigger tools.
- Tool arguments are schema-validated; unknown tools, excessive calls, oversized results, and timeouts fail closed.
- A draft or recommendation never triggers publishing, messaging, ad spend, price/stock changes, payment, or refunds.
- Seller confirmation is required for every permitted write; idempotency prevents duplicate writes.
- Conversation memory is isolated between sellers and users and cannot be used to retrieve another tenant's context.
- Provider usage is reserved and settled through the durable usage ledger; unknown outcomes are not blindly retried.
- Browser E2E demonstrates a real seller conversation: ask Rina to investigate a product, receive cited findings (or an honest unavailable response), build a marketing plan, preview a draft, and confirm an allowed growth-link action.

## Implementation order

1. Introduce a tenant-scoped conversation/task API and persistence contract; keep the existing local companion route explicitly separate from the marketing agent.
2. Register the implemented catalog-search adapter in a typed, allowlisted model tool registry, with strict argument validation and tool-result size limits.
3. Extend the provider boundary from one-shot copy generation to bounded tool-calling turns with a strict typed tool registry.
4. Implement tenant-scoped catalog detail reads and tests.
5. Implement a public research adapter, source normalization, citations, timeouts, and fail-closed behavior. Enable it only when a vetted provider and credentials are configured.
6. Connect planning, drafting, performance analysis, and approved growth-link actions through the same orchestrator.
7. Add seller-facing conversation UI and end-to-end tests, then verify cost limits and tenant isolation.

## Release gate

Rina is not accepted as an intelligent marketing agent until the conversation, discovery, research, planning, and controlled-action acceptance tests pass. A green test for the existing draft endpoint alone is insufficient.
