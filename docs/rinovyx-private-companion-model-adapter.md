# Private companion model adapter

This branch adds a provider-neutral, server-side OpenAI-compatible chat-completions adapter and the Hana host persona. It does **not** activate an external provider, publish a chat endpoint, deploy a service, or enable billing.

## Server environment

The adapter can be configured by a future private runtime composition root with:

- `RINOVYX_LLM_BASE_URL`: HTTPS API base URL (for example, an approved provider's `/v1` endpoint).
- `RINOVYX_LLM_API_KEY`: secret stored only in the server's secret manager.
- `RINOVYX_LLM_EFFICIENT_MODEL`: low-cost model identifier.
- `RINOVYX_LLM_ADVANCED_MODEL`: optional higher-capability model identifier.

The environment factory returns `null` when no provider values are present and rejects partial configuration. The adapter rejects non-HTTPS remote endpoints, redirects, malformed usage data, and non-success responses; provider response bodies and credentials are not copied into errors or logs.

## Activation gate

Do not set provider credentials or activate a hosted model until the provider's terms explicitly permit the intended use, privacy and data-processing requirements have been reviewed, and the owner has approved any paid billing. Do not send real customer, seller, payment, or other sensitive data during initial tests. A free API tier is not assumed to be suitable for production or consumer-facing use.

The current companion route remains local-only until a separately reviewed composition change injects the model provider. A working adapter unit test is not evidence of a live model connection.
