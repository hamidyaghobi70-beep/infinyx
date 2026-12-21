# Rina Local Model: Zero-Incremental-Cost Readiness Runbook

Status: prepared for a future local smoke test; no model provider is approved or activated.

## Objective

Verify that a Persian-capable model can serve Rina through Ollama's OpenAI-compatible API and complete a structured tool round trip, but only on infrastructure that has already been approved and demonstrably adds **zero incremental compute, licensing, storage, or service cost**.

This is not authorization to rent a GPU, start a paid cloud instance, consume trial credits that can convert to charges, or connect Rina to a remote model endpoint.

## Implemented Rina runtime

- Multi-turn orchestration: `src/core/rinovyx-rina-conversation-runtime.ts`.
- OpenAI-compatible provider adapter with response-size and timeout bounds.
- Tenant/user-scoped PostgreSQL conversation history with revision control (migration 101).
- Tenant-bound seller profile/catalog tools and strict model tool registry.
- Marketing plan and evidence-based draft tools; drafts only, no publishing or messaging.
- Durable AI usage reservation, dispatch, settlement and unknown-outcome handling.
- Conversation activation is disabled by default. Provider usage remains fail-closed while the durable provider-budget policy is disabled or incomplete.
- Lead discovery/review is deferred from the active RINOVYX V1 API. Historical schema or dormant implementation code must not be interpreted as an available V1 capability.

## Candidate model

- Candidate for evaluation: `qwen3:4b`; verify the exact model tag and license before any commercial use.
- Runtime candidate: Ollama with its OpenAI-compatible API.
- Model size, quantization, latency, memory use and tool-call quality must be measured on the already-approved machine. Do not automatically upgrade to a larger model or provision additional compute.

## Zero-cost approval gate

Before running any model or configuring the application:

1. Identify the exact machine and confirm it is already provisioned for an approved workload.
2. Demonstrate that starting Ollama and loading the model adds no compute, licensing, storage, bandwidth, or service charge.
3. Confirm that the model license permits the intended commercial use.
4. Keep inference bound to loopback on the same host as the application. Do not expose port 11434 publicly.
5. Do not use real seller, buyer, customer, lead, order, or personal data in testing.
6. Obtain separate Founder approval after the zero-incremental-cost evidence is documented.

A model installed on Google Cloud or another remote cloud VM is **not** a loopback-local provider for the RINOVYX application merely because it exposes an OpenAI-compatible API or is privately networked. Remote HTTPS inference is blocked by the current V1 policy. Do not connect such an endpoint.

## Bounded smoke test

Only after all approval gates above are met, run from the repository root on the approved host:

```bash
chmod +x scripts/rinovyx-rina-gpu-smoke.sh
RINOVYX_RINA_MODEL=qwen3:4b ./scripts/rinovyx-rina-gpu-smoke.sh
```

The script checks GPU visibility, starts Ollama on loopback only if needed, refuses a non-loopback listener, loads the selected model, tests a Persian response requesting a `catalog_search` function call, validates the JSON arguments, returns a bounded mock catalog result, and verifies a final Persian response. Evidence is saved under `/tmp/rinovyx-rina-gpu-smoke`.

Expected terminal markers:

- `PERSIAN_CHAT=PASS`
- `FUNCTION_CALL=PASS`
- `TOOL_ROUND_TRIP=PASS`
- `SMOKE_TEST=PASS`

A fluent Persian answer alone is not a successful agent test. If any marker is absent, record the failure; do not provision more compute automatically.

## Runtime configuration reference

The application accepts these variables, but they must remain unset/disabled until the approval gates and all separate activation gates are satisfied:

```dotenv
RINOVYX_RINA_CONVERSATION_ENABLED=false
RINOVYX_RINA_PROVIDER_BASE_URL=http://127.0.0.1:11434/v1
RINOVYX_RINA_PROVIDER_API_KEY=ollama-local
RINOVYX_RINA_PROVIDER_MODEL=qwen3:4b
RINOVYX_RINA_PROVIDER_TIMEOUT_MS=60000
```

The API key above is a placeholder for a loopback-only Ollama endpoint, not a cloud credential. Never commit secrets or paste credentials into chat.

**Keep `RINOVYX_RINA_CONVERSATION_ENABLED=false`.** Activation also requires the authenticated RINOVYX API configuration, applied database migrations, a correctly priced and enabled provider-budget policy, passing CI, a real model tool-call round trip through the application, and authenticated browser E2E. Do not set a budget from guessed prices or enable unmetered usage.

## Acceptance record

If an approved smoke test is eventually run, record the machine, runtime version, exact model tag, quantization, license reference, measured incremental cost (which must be zero), Persian result, function-call result, latency, memory use and failures. Do not record secrets or use real seller/buyer personal data.

## Safety and V1 boundary

- No GPU rental, paid cloud provisioning, paid/free-trial inference endpoint, or remote model endpoint is authorized by this runbook.
- Never expose Ollama port 11434 to the public internet.
- Do not connect a Google Cloud-hosted model to the RINOVYX V1 provider.
- Do not enable conversation, provider credentials, or a provider budget without separate Founder approval.
- A passing smoke test does not make Rina production-ready. Provider-budget configuration, full CI, security review and authenticated end-to-end tests remain separate acceptance gates.
