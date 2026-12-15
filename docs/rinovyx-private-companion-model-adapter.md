# Private companion model adapter

This branch adds a provider-neutral, server-side OpenAI-compatible chat-completions adapter, the Hana host persona, an authenticated private chat route, and a private chat interface. Hana now requires authenticated workspace selection and uses the existing PostgreSQL provider-cost ledger before dispatch. It does not activate an external provider, publish a chat endpoint, deploy a service, or enable billing.

## Runtime activation

The model is disabled by default. It can only be enabled when the authenticated private API is also enabled and the operator explicitly confirms provider terms and data-processing approval.

Server environment values:

- `RINOVYX_LLM_ENABLED=true`: explicit model activation switch.
- `RINOVYX_LLM_TERMS_APPROVED=true`: explicit operator attestation that the provider terms and data-processing terms have been reviewed and approved for the intended use.
- `RINOVYX_LLM_PROVIDER_ID`: stable provider identifier; must exactly match the enabled database budget policy.
- `RINOVYX_LLM_BASE_URL`: HTTPS API base URL (for example, an approved provider's `/v1` endpoint).
- `RINOVYX_LLM_API_KEY`: secret stored only in the server's secret manager.
- `RINOVYX_LLM_EFFICIENT_MODEL`: low-cost model identifier.
- `RINOVYX_LLM_ADVANCED_MODEL`: optional higher-capability model identifier.
- `RINOVYX_LLM_INPUT_COST_PER_MILLION_MICROUSD`: provider input-token price in micro-USD per million tokens.
- `RINOVYX_LLM_OUTPUT_COST_PER_MILLION_MICROUSD`: provider output-token price in micro-USD per million tokens.
- `RINOVYX_LLM_MAX_TURN_COST_MICROUSD`: maximum estimated cost allowed for one turn, in micro-USD.

For a genuinely free provider tier, both token price values must be confirmed as zero by the provider's current terms and billing rules. A zero value must never be used merely to bypass the budget guard. The estimate is a preflight cap, not a substitute for provider-side spending limits or invoice reconciliation. Before dispatch, Hana reserves a durable ledger entry in the authenticated tenant transaction, checks that the database policy provider/model and token ceilings match the configured adapter, and commits the DISPATCHED state. Actual token usage is settled after the response. Uncertain outcomes remain protected as UNKNOWN_OUTCOME; retries with the same request ID are never dispatched again.

The environment factory returns no provider when the model is disabled and rejects incomplete or unsafe configuration. The adapter rejects non-HTTPS remote endpoints, redirects, malformed usage data, and non-success responses; provider response bodies and credentials are not copied into errors or logs.

## Privacy and activation gate

Hana's route is behind the authenticated `/api` session and CSRF boundary. The browser never receives the provider key. The current chat keeps recent turns in page memory only; it does not persist them in the database. Workspace selection comes from authenticated `/api/workspaces`; the server independently verifies membership through `withTenantTransaction`. Each request carries a UUID idempotency key and SHA-256 fingerprint. The browser keeps only the pending request ID and a one-way message/tenant fingerprint in session storage, never the message text, so a page reload can safely retry an ambiguous request without persisting chat content. The ledger records provider-cost evidence only; it is not a customer AI-credit or billing ledger. The current policy schema selects one model per provider budget policy, so leave `RINOVYX_LLM_ADVANCED_MODEL` unset unless the policy schema is extended to account for tier-specific models. The configured provider response model must exactly match the reserved model identifier. The model receives only the current message and a bounded recent history. No seller, buyer, order, payment, or other sensitive business data should be sent during initial testing.

Do not set provider credentials or activate a hosted model until the provider's terms explicitly permit the intended use, privacy and data-processing requirements have been reviewed, and the owner has approved any paid billing. A free API tier is not assumed to be suitable for production or consumer-facing use.

If no model provider is composed, Hana's endpoint returns an explicit unavailable response. It never substitutes a canned local answer while claiming that it came from a language model.
