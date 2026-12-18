# Qwen3-4B hosted provider integration contract

Status: implementation contract only. This document does not claim that a runtime adapter or a live model connection exists.

## Target

- Primary model identifier: `Qwen/Qwen3-4B` (or the provider's documented alias for the same model).
- Serving mode: hosted endpoint reachable by the INFINYX server.
- API shape: OpenAI-compatible Chat Completions, unless the selected provider documents a different API.
- Existing T4 connection: preserve as a fallback until Qwen3-4B passes an end-to-end smoke test.

The official Qwen model card documents serving through vLLM or SGLang with OpenAI-compatible APIs. Provider-specific endpoint and request behavior must be confirmed against the actual hosting service.

## Required server-side configuration

Use deployment environment variables; never commit credentials:

| Variable | Purpose |
| --- | --- |
| `INFINYX_LLM_PROVIDER` | Provider adapter identifier, e.g. `openai-compatible` |
| `INFINYX_LLM_BASE_URL` | Trusted HTTPS base URL for the hosted inference service |
| `INFINYX_LLM_MODEL` | Provider model identifier / alias |
| `INFINYX_LLM_API_KEY` | Secret credential, stored only in deployment secrets |
| `INFINYX_LLM_TIMEOUT_MS` | Request timeout, bounded by server policy |

Do not place real values or credentials in this file, source control, issue comments, client-side bundles, or logs.

## Request contract

The adapter should send a server-side request to:

`POST {INFINYX_LLM_BASE_URL}/chat/completions`

with a bearer token from `INFINYX_LLM_API_KEY` and a JSON body containing:

- `model`: configured `INFINYX_LLM_MODEL`
- `messages`: validated system/user/assistant messages
- `stream`: explicitly selected by the caller; default false until streaming is implemented and tested
- bounded `max_tokens` and other sampling parameters

Only send provider-specific options (including Qwen thinking-mode controls) when the selected provider explicitly documents support. Do not assume every OpenAI-compatible host implements the same extensions.

## Required safeguards

1. Validate message roles, content types, message count, and request size before calling the provider.
2. Enforce a finite timeout and bounded retry policy; do not retry non-idempotent operations blindly.
3. Restrict the configured base URL to an operator-approved HTTPS host. Do not accept arbitrary user-supplied URLs.
4. Never log authorization headers, API keys, or full sensitive prompts.
5. Return normalized errors without exposing provider credentials, internal URLs, or raw stack traces.
6. Apply tenant authentication and rate limits before forwarding requests.
7. Keep T4 available as fallback until Qwen has passed health and functional checks.
8. Do not silently route requests to a different provider or model.

## Activation checklist

- [ ] Confirm the actual hosted provider and its documented API base URL.
- [ ] Store the provider credential in the deployment secret manager.
- [ ] Implement the provider adapter in the real application runtime (the current repository inspection did not establish the server entry point).
- [ ] Add mocked unit tests for request mapping, timeout, invalid configuration, and secret redaction.
- [ ] Add a protected health/smoke check that verifies the configured model identifier.
- [ ] Run typecheck, unit tests, and deployment smoke test.
- [ ] Switch the primary model only after a successful live response; retain T4 fallback during rollout.

## Current repository status

At the time this contract was added, repository searches did not identify an existing Qwen, Ollama, or OpenAI-compatible LLM adapter. The package metadata declares a Node.js/TypeScript service, but the inspected paths did not establish the actual application entry point. Therefore this document is a safe integration specification, not a claim of completed model connectivity.

## Upstream references

- Qwen3-4B model card: https://huggingface.co/Qwen/Qwen3-4B
- Qwen3 model documentation: https://qwen.readthedocs.io/
