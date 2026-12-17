# Rina Local Model: One-Hour GPU Session Runbook

Status: preparation checklist for RM10. This runbook does not claim that a GPU server, model, or provider account is already provisioned.

## Objective

Use one short, prepaid or credited GPU session to verify that a Persian-capable open-weight model can run and answer through a private OpenAI-compatible endpoint. The session is a technical smoke test, not the completion or acceptance of the Rina agent.

## Current repository boundary

- The current `src/core/rinovyx-marketing-language-model.ts` is a one-shot caption-generation adapter. It is not a multi-turn conversation runtime and does not implement model tool-calling.
- `src/core/rinovyx-marketing-language-provider.ts` currently exposes a caption-shaped provider contract.
- `src/core/rinovyx-rina-tool-registry.ts` allows only tenant-bound catalog search and product detail reads. It is not yet connected to a model-driven conversation loop.
- Do not point the existing caption adapter at a local model and call that agentic Rina. A separate, typed conversation/tool-calling provider contract and orchestrator are required.
- Never expose an Ollama or inference server directly to the public internet. Put it behind authenticated TLS or a private tunnel, and keep credentials out of Git.

## Candidate model for the first smoke test

- First candidate: Qwen3 4B, quantized build supplied by the selected runtime.
- GPU target: at least 8 GB VRAM for a small quantized model; 12 GB VRAM is preferred for this first trial.
- Runtime candidate: Ollama with its OpenAI-compatible API, if the provider offers a maintained Ollama image/application.
- The exact model tag and license must be rechecked at session time. Confirm the selected model's license permits the intended commercial use before production.
- If Qwen3 4B is unavailable or tool-call behavior is poor, record the failure; do not silently switch to a larger, more expensive GPU.

## Before starting the billable clock

1. Create/verify the provider account and Iranian Rial payment method.
2. Ask support whether the free trial or welcome credit explicitly covers GPU instances, not just CPU VPS, object storage, or marketplace apps.
3. Confirm GPU availability, VRAM, CPU/RAM, disk, hourly rate, minimum billing increment, provisioning time, and what happens to local files after stop/delete.
4. Prefer a prebuilt Ollama image/application. If unavailable, use a tested startup script and a model image/cache only if the provider confirms it persists.
5. Ensure the model download can complete within the session. If no cache or preloaded image exists, the one-hour target is at risk.
6. Prepare a private endpoint and access method. Do not open an unauthenticated inference port to the internet.

## Prepared smoke-test command

The repository now contains `scripts/rinovyx-rina-gpu-smoke.sh`. After selecting a GPU image with Ollama installed, run:

```bash
chmod +x scripts/rinovyx-rina-gpu-smoke.sh
RINOVYX_RINA_MODEL=qwen3:4b ./scripts/rinovyx-rina-gpu-smoke.sh
```

The script checks NVIDIA GPU visibility, starts Ollama on loopback if needed, refuses non-loopback listeners, pulls the selected model, checks a Persian response, and requires a `catalog_search` function call. It stores bounded smoke-test evidence under `/tmp/rinovyx-rina-gpu-smoke`. It does not open firewall ports, configure a public endpoint, or deploy the model into production. Ollama must already be installed in the selected image.

## One-hour session sequence

- 0-10 min: verify GPU, driver/runtime, disk, network, and private access.
- 10-30 min: start Ollama and pull/load the selected model (skip pull only if the exact model is already cached).
- 30-40 min: run Persian comprehension and response-quality smoke tests.
- 40-50 min: test structured JSON and one tool-call round trip at the runtime level.
- 50-60 min: verify latency, restart behavior, endpoint protection, and save logs/configuration outside ephemeral storage.

If provisioning or model download consumes the time budget, stop and preserve evidence; do not extend the rental without the owner's approval.

## Acceptance checks for this session

- Model loads successfully and reports the expected model tag.
- Persian multi-turn conversation works for at least three turns.
- Model can emit a valid tool call in the runtime's supported format; a mock tool result can be passed back and answered correctly.
- Response latency and memory/VRAM use are recorded.
- The endpoint is not publicly reachable without authentication.
- Model license and exact quantization artifact are recorded.
- No seller data or production secrets are used during this smoke test.

## Provider trial notes (recheck before purchase)

- ServerNet GPU page currently advertises hourly GPU instances, selectable applications including Ollama, and rates starting at 8,800 Toman/hour. Its page says provisioning/waiting is not billed, but does not promise a free GPU hour. It also warns that local files are deleted after completed shutdown. Verify current GPU stock and the exact billable start/stop behavior in the account before ordering.
- FerdowsiCloud advertises 100,000 Toman gift credit / trial messaging and a GPU catalog with hourly rates. Its public pages do not clearly establish that the gift credit is eligible for GPU compute. Obtain written support confirmation before relying on it.
- IranServer advertises GPU cloud from 62,000 Toman/hour; its public page describes free object storage/CDN tiers, not a free GPU hour.
- A free CPU cloud VPS trial is not sufficient for this model test unless it includes an actual supported GPU.

## Secrets and safety

- Never commit provider tokens, SSH private keys, passwords, or inference API keys.
- Do not paste credentials into chat.
- Use a dedicated temporary key/token with minimum permissions and revoke it after the test if no longer needed.
- Keep the inference service private; do not expose raw Ollama port 11434 publicly.
- Do not use production buyer or seller personal data in model tests.

## Outcome

Record provider, instance SKU, GPU/VRAM, runtime version, model tag, license URL, start/end timestamps, actual billable duration, total Toman charged/credited, Persian test result, tool-call result, latency, and any failure. Stop the instance after collecting evidence. Do not deploy or connect the experimental endpoint to production until the separate agentic conversation contract and security tests pass.
