# RINOVYX Smart Marketing Agent — Language Model Adapter

## Status

The adapter supports an optional OpenAI-compatible Chat Completions provider. The deterministic local policy engine remains authoritative and always runs first. The model is called only when local checks return approved. If provider configuration is absent, the request fails, or the model response fails structural, language, or safety validation, the agent falls back to the local draft.

This adapter drafts Persian copy only. It does not publish content, send messages, launch ads, or spend money. The trusted application code retains the official destination and call-to-action.

## Runtime configuration

Configure these secrets/environment variables in the deployment environment (for example, Render); never commit API keys:

- RINOVYX_MARKETING_LLM_ENABLED: must be exactly `true` to permit external model calls; keep unset or false until provider, privacy terms, and staging evaluation are approved. This is an independent kill switch.
- RINOVYX_MARKETING_LLM_BASE_URL: HTTPS provider base URL, commonly ending in /v1, or the full /v1/chat/completions endpoint.
- RINOVYX_MARKETING_LLM_API_KEY: provider API key.
- RINOVYX_MARKETING_LLM_MODEL: exact model identifier supported by that provider.
- RINOVYX_MARKETING_LLM_TIMEOUT_MS: optional timeout; defaults to 60000 ms and is clamped to 5000–90000 ms.

The explicit enable flag and all three required connection values must be present before any outbound request is made. In addition, the PostgreSQL AI usage budget policy must be explicitly enabled and admit a durable reservation; it is seeded disabled. The API caller must supply a stable `Idempotency-Key` header for provider-assisted generation. Without that key, the request remains on the local draft path. HTTPS is required except for localhost development. URLs containing credentials, query strings, or fragments are rejected. HTTP redirects are rejected so the bearer credential cannot be forwarded to a redirect destination.

The timeout is deliberately quality-oriented rather than optimized for the shortest response time. It remains bounded to prevent an unresponsive provider from occupying application resources indefinitely.

## Data minimization and safety

Only the minimum product-marketing context is sent: business description, product name and description, category, channel, and selected character. The optional seller objective (awareness, consideration, or purchase intent) currently affects the deterministic strategy response, not the model prompt. The seller's store name and storefront URL are not sent. Customer records, orders, payment details, bank information, credentials, tenant identifiers, and buyer contact details are not sent to the model.

The model is a copywriting component, not the policy authority. Local deterministic checks gate execution. The adapter validates the exact output shape, required opening, Persian-language proportion, Persian-specific character signals (to reject Arabic-only prose), and known Latin product terms. Provider response bodies are bounded to 64 KiB before JSON parsing. It rejects unexpected fields, malformed or overlong JSON, repetitive alternatives or duplicate angle labels, brand-name leakage, detected medical/guarantee claims, contact details, email addresses, and URLs. The language and unsafe-content checks are defense-in-depth heuristics, not a complete moderation system; the local policy engine remains mandatory and provider output must never be treated as a source of truth.

The official storefront destination, price, product availability, purchase call-to-action, permissions, and any financial state remain controlled by trusted application code. Any model failure returns the local rules-based draft.

## Quality expectations

The Persian language requirement is substantive: copy must read naturally to Iranian audiences and must not resemble literal English translation. Three alternatives must offer meaningfully different communication angles. Product facts must remain faithful to seller-supplied data; the model must not invent price, stock, discounts, origin, certifications, medical outcomes, guarantees, or customer testimonials.

The focused test suite covers provider configuration, durable reservation fail-closed behavior, valid Persian output, known Latin product tokens, English-dominant output rejection, unsafe and unexpected fields, endpoint validation, bounded response bodies, redirects/HTTP errors, and timeout fallback. Passing these tests is necessary but does not by itself constitute final engineering approval or proof of real-provider quality.

## Provider compatibility and rollout

The provider must support the OpenAI Chat Completions request/response shape and JSON-object response mode. Provider-specific authentication or incompatible response formats require a dedicated adapter rather than weakening validation.

1. Select a provider only after reviewing Persian quality, data processing, retention, region, pricing, and uptime terms.
2. Set the required environment variables in the deployment secret store; never paste API keys into chat or commit them.
3. Deploy to staging only after the code review and required CI checks pass.
4. Evaluate a representative Persian golden dataset across product categories, channels, and both character voices.
5. Test unsupported claims, malformed responses, timeout, provider outage, and local fallback.
6. Keep production fallback enabled and monitor request volume and token spend before considering any expansion.

No live provider is active merely because this adapter exists. A valid provider credential, the explicit enable flag, and an explicitly configured runtime are all required.