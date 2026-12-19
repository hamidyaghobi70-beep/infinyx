# Hooshvana Provider Review — 2026-12-19

Status: research snapshot only. No provider is activated, no key is stored, and no paid request is authorized.

## Official references
- Pricing and wallet rules: https://hooshvana.ir/pricing
- Quick start and account/API-key setup: https://hooshvana.ir/docs/quickstart
- API model catalogue and pricing units: https://hooshvana.ir/docs/api/models
- Chat completions and tool-call response contract: https://hooshvana.ir/docs/api/chat-completions

## Current pricing observations
The live pricing page currently lists:
- `openai/gpt-6-luna`: 33,915 toman input / 169,575 toman output per 1M tokens.
- `openai/gpt-6.2-sol`: 678,300 toman input / 3,391,500 toman output per 1M tokens.
- `openai/gpt-6.2-astra`: 2,713,200 toman input / 13,566,000 toman output per 1M tokens.
- `deepseek/deepseek-v4-flash`: 30,524 toman input / 61,047 toman output per 1M tokens.
Prices are a dated observation, exclude VAT according to the pricing page, and can change with the provider's exchange-rate basis. Do not treat these values as permanent configuration.

The earlier `openai/gpt-oss-120b` candidate and its previously observed rate must not be treated as the current default without checking the live catalogue again. No final model is approved by this note.

## Currency and integer accounting
The application cost calculator stores integer currency minor units per million tokens. Hooshvana's model catalogue distinguishes:
- `pricing.input_per_million` / `pricing.output_per_million`: IRR per million tokens.
- `pricing.toman.input_per_million` / `pricing.toman.output_per_million`: toman per million tokens.
- `x-hooshvana-cost-rial`: provider-reported cost in rial.

For an IRR ledger snapshot, persist the rial values (integer IRR) as the integer minor-unit values; do not copy the toman display values into an IRR column. If a reviewed provider response supplies only toman, convert toman to rial by multiplying by 10 using integer arithmetic before persistence. Keep source values, source timestamp, provider/model, pricing version, and evidence together. Never use floating-point arithmetic for monetary conversion.

## Activation gates
1. Keep Rina disabled by default.
2. Select a model only after checking current catalogue availability, Persian output quality, and actual function/tool calling with Rina's exact tool schema.
3. Create a dedicated API key for private staging, restrict allowed models/endpoints/IP where supported, and set conservative daily and monthly hard spending caps.
4. Use a small test balance only after the founder explicitly approves a paid smoke test.
5. Store the key only in the backend secret manager; never in browser code, repository files, logs, or chat.
6. Reconcile provider-reported token usage and rial cost against the durable reservation ledger, including timeout/unknown-outcome handling.
7. Do not enable production or customer-facing paid AI until tests and budget controls pass and the founder separately approves activation.

## Decision
Hooshvana remains the selected integration target, not an activated service. The current model choice remains open pending tool-call and Persian-quality verification. This document does not authorize purchase, secret insertion, provider dispatch, budget enablement, deployment, merge, or release.
