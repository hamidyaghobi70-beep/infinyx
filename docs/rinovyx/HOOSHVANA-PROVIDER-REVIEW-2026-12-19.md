# Hooshvana Provider Review — 2026-12-19

Status: research snapshot only. No provider is activated, no key is stored, and no paid request is authorized.

## Official references
- Pricing and wallet rules: https://hooshvana.ir/pricing
- Quick start and account/API-key setup: https://hooshvana.ir/docs/quickstart
- API model catalogue and pricing units: https://hooshvana.ir/docs/api/models
- Chat completions and tool-call response contract: https://hooshvana.ir/docs/api/chat-completions

## Final V1 model selection for first staging purchase

Selected model: `deepseek/deepseek-v4.1-flash` (DeepSeek V4.1 Flash).

The current Hooshvana model catalogue describes this model as a fast, low-cost model with approximately one-million-token context, image input, tool calling, JSON output and reasoning. Hooshvana currently rates its Persian quality 4/5. This combination is the strongest cost/feature fit found for Rina's V1 workflow: Persian seller conversation, reading the seller's catalog through constrained tools, marketing planning and draft generation.

Catalogue snapshot observed 2026-12-19:
- Input: approximately 16,868 toman per 1M tokens.
- Output: approximately 161,935 toman per 1M tokens.
- Prices exclude VAT and can change. Re-check the live model catalogue immediately before wallet top-up and budget configuration.

The earlier `openai/gpt-oss-120b` candidate is superseded. Do not purchase a different model for Rina V1 unless the selected model is unavailable or fails the bounded staging acceptance test. This selection is a procurement recommendation; Persian quality and tool calling must still pass the actual Rina integration test before activation.

## Currency and integer accounting
The application cost calculator stores integer currency minor units per million tokens. Hooshvana's model catalogue distinguishes:
- `pricing.input_per_million` / `pricing.output_per_million`: IRR per million tokens.
- `pricing.toman.input_per_million` / `pricing.toman.output_per_million`: toman per million tokens.
- `x-hooshvana-cost-rial`: provider-reported cost in rial.

Hooshvana documents `pricing.input_per_million` and `pricing.output_per_million` as IRR per million tokens, and `pricing.toman.*` as toman values actually deducted from the wallet. It also documents `x-hooshvana-cost-rial` as the provider-reported cost header. The current RINOVYX cost ledger uses integer minor units with an ISO currency code: for an IRR ledger snapshot, store the documented IRR amount as integer IRR; if the provider response supplies only the toman wallet amount, multiply by 10 using integer arithmetic before storing as IRR. Preserve the original toman value, converted IRR value, source timestamp, provider/model, pricing version, and evidence together. Never use floating-point arithmetic for monetary conversion.

## Activation gates
1. Keep Rina disabled by default.
2. Select a model only after checking current catalogue availability, Persian output quality, and actual function/tool calling with Rina's exact tool schema.
3. Create a dedicated API key for private staging, restrict allowed models/endpoints/IP where supported, and set conservative daily and monthly hard spending caps.
4. Use a small test balance only after the founder explicitly approves a paid smoke test.
5. Store the key only in the backend secret manager; never in browser code, repository files, logs, or chat.
6. Reconcile provider-reported token usage and rial cost against the durable reservation ledger, including timeout/unknown-outcome handling.
7. Do not enable production or customer-facing paid AI until tests and budget controls pass and the founder separately approves activation.

## Decision
Hooshvana remains the selected integration target, not an activated service. The selected V1 model for first staging purchase is `deepseek/deepseek-v4.1-flash`; production activation remains blocked pending live Persian-quality, tool-call, budget and reconciliation tests. This document does not authorize purchase, secret insertion, provider dispatch, budget enablement, deployment, merge, or release.
