# Rina Local Model: GPU Smoke-Test Runbook

Status: implementation-prepared; no GPU rental, model download, provider account, or production activation is claimed.

## Objective

Run one bounded GPU session to verify that the selected Persian-capable model works through Ollama's private OpenAI-compatible API and can emit a structured tool call. This is a model/runtime smoke test, not a production launch.

## Implemented Rina runtime

- Multi-turn conversation orchestration: `src/core/rinovyx-rina-conversation-runtime.ts`.
- OpenAI-compatible provider adapter with response-size and timeout bounds.
- Tenant/user-scoped PostgreSQL conversation history with compare-and-swap revision control (migration 101).
- Tenant-bound seller profile/catalog tools and strict model tool registry.
- Marketing plan and evidence-based draft tools; drafts only, no publishing or messaging.
- Durable AI usage reservation, dispatch, settlement and unknown-outcome handling.
- Durable seller lead review queue and review-only API (migration 102); live source connectors are not yet installed.
- Conversation activation is disabled by default. Provider usage also remains fail-closed while the durable provider budget policy is disabled or incomplete.

## First model candidate

- Candidate: `qwen3:4b` (confirm exact tag and current license before commercial use).
- Prefer 12 GB VRAM for this first test; 8 GB may work with a suitable quantization/runtime but leaves less headroom.
- Runtime: Ollama with its OpenAI-compatible API.
- Do not upgrade to a larger GPU/model automatically if the first candidate fails. Record the failure and review latency, VRAM and tool-call quality first.

## Before the billable clock starts

1. Use an Iranian provider/payment method where available.
2. Ask support to confirm in writing that any trial credit covers GPU compute specifically.
3. Confirm GPU stock, VRAM, driver/runtime, RAM, disk, hourly rate, billing increment, startup time and deletion behavior.
4. Prefer a prebuilt Ollama image. If Ollama is not already installed, the supplied smoke script will stop; do not spend the rental window installing an untested stack.
5. Confirm the model download can finish within the session or that the exact model is preloaded.
6. Keep SSH and inference access private. Never expose port 11434 publicly.

## Smoke-test command

From the repository root on the GPU instance:

```bash
chmod +x scripts/rinovyx-rina-gpu-smoke.sh
RINOVYX_RINA_MODEL=qwen3:4b ./scripts/rinovyx-rina-gpu-smoke.sh
```

The script checks NVIDIA GPU visibility, starts Ollama on loopback only if needed, refuses a non-loopback listener, pulls the model, tests a Persian response requests a `catalog_search` function call, validates the emitted JSON arguments, returns a bounded mock catalog result to the model, and verifies that the model produces a final Persian response. Evidence is saved under `/tmp/rinovyx-rina-gpu-smoke`. The script does not open a firewall port, configure public ingress, connect to production, or activate the Rina API.

Expected terminal markers:

- `PERSIAN_CHAT=PASS`
- `FUNCTION_CALL=PASS`
- `TOOL_ROUND_TRIP=PASS`
- `SMOKE_TEST=PASS`

If any marker is absent, the smoke test has failed. Do not treat a fluent Persian answer alone as a successful agent test.

## Runtime configuration after the smoke test

The application uses these exact variables:

```dotenv
RINOVYX_RINA_CONVERSATION_ENABLED=false
RINOVYX_RINA_PROVIDER_BASE_URL=http://127.0.0.1:11434/v1
RINOVYX_RINA_PROVIDER_API_KEY=ollama-local
RINOVYX_RINA_PROVIDER_MODEL=qwen3:4b
RINOVYX_RINA_PROVIDER_TIMEOUT_MS=60000
```

The API key value above is a non-secret placeholder for a loopback-only Ollama endpoint; it is not a real cloud credential. Keep the endpoint bound to loopback. For a remote private endpoint, use HTTPS and a dedicated secret; do not paste it into chat or commit it.

**Keep `RINOVYX_RINA_CONVERSATION_ENABLED=false` for now.** Enabling the conversation route also requires the authenticated RINOVYX API configuration, applied database migrations, a correctly priced and enabled provider-budget policy, passing CI, a real model tool-call round trip through the application, and authenticated browser E2E. Do not set a budget from guessed prices or enable unmetered usage.

## One-hour session sequence

- 0-10 min: verify GPU, driver, disk, network and private SSH access.
- 10-30 min: verify Ollama and load/pull the exact model.
- 30-40 min: run Persian response tests.
- 40-50 min: run the structured tool-call test and record the output.
- 50-60 min: record latency, VRAM, restart behavior and total actual billable time; copy evidence out of ephemeral storage and stop the instance.

If provisioning or download consumes the budget, stop the session. Do not extend the rental without the owner's explicit approval.

## Acceptance record

Record provider, SKU, GPU/VRAM, runtime version, exact model tag, quantization, license URL, session timestamps, actual billable minutes, Toman charged/credited, Persian result, function-call result, latency and failures. Do not use real seller/buyer personal data.

## Safety

- Never commit provider tokens, SSH private keys, passwords or inference API keys.
- Do not paste credentials into chat.
- Do not use production seller/buyer data for model testing.
- Do not expose Ollama port 11434 to the public internet.
- Stop the GPU instance after evidence collection.

## Production gate

A passing GPU smoke test does not mean Rina is finished or production-ready. Live approved discovery adapters, persistent source ingestion, conversion attribution for discovered leads, provider-budget configuration, full CI, security review and authenticated end-to-end tests remain separate acceptance gates.
