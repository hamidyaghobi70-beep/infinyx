# Rinovyx — Qwen3-4B integration workspace

This branch is an isolated integration workspace for connecting Rinovyx's server-side chat API to either a temporary Qwen3-4B endpoint hosted by Google Colab or a Neon AI Gateway model explicitly enabled for the selected Neon branch.

> **Status: integration only; not production-ready.** Provider adapters and the server contract are implemented, but a live model smoke test has not passed. Google Colab GPU availability is currently quota-limited. The standalone JWT adapter is development/test-only and does not replace platform identity, tenant membership, role authorization, or database row-level security.

## Included

- `POST /api/chat`: bounded JSON input, authentication middleware, request rate limiting, and normalized provider errors.
- `QwenColabClient`: HTTPS-only, bearer-token protected OpenAI-compatible client pinned to `Qwen/Qwen3-4B`.
- `NeonAiGatewayClient`: branch-scoped client with model-catalog verification against `/v1/models`.
- `GET /health`: process liveness endpoint.
- Unit tests for provider contracts and server behavior.

## Requirements

- Node.js 22.12 or newer
- npm
- A model endpoint and credentials only for a live provider test

## Local development

```bash
npm ci
npm run typecheck
npm test
npm run build
npm start
```

The server listens on `PORT` (default `3000`).

## Provider configuration

Copy `.env.example` to a private local `.env` file. Configure one provider only. Never commit tokens or paste them into issues, pull requests, or chat messages.

For the temporary Colab bridge, set `INFINYX_LLM_PROVIDER=qwen-colab`, `INFINYX_LLM_MODEL=Qwen/Qwen3-4B`, `QWEN_COLAB_BASE_URL` to the HTTPS origin of the private tunnel, and `QWEN_COLAB_TOKEN` to a fresh random bearer token shared only between the server and private Colab process.

For Neon AI Gateway, set `INFINYX_LLM_PROVIDER=neon-ai-gateway`, `INFINYX_LLM_MODEL` to the exact model ID reported as enabled by that branch's `GET /v1/models`, and configure the branch-scoped `NEON_AI_GATEWAY_BASE_URL` and server-side `NEON_AI_GATEWAY_TOKEN` with invoke scope.

Do not assume Qwen3-4B is available in Neon. The live model catalog is authoritative. If the model is absent or disabled, keep Colab as the intended fallback.

## Authentication and release gate

The `INFINYX_AUTH_MODE=isolated-test-jwt` adapter is strictly for local integration tests and must never be enabled in production. A signed `tenant_id` claim alone is not proof of tenant membership.

Before public or production deployment, Rinovyx must integrate its selected identity boundary and enforce, in the same request/transaction path:

1. trusted identity-to-internal-user resolution;
2. active tenant membership and role authorization;
3. tenant-scoped database access with row-level security;
4. revocation/expiry handling and negative security tests.

Until those controls exist and are verified, `/api/chat` must remain fail-closed in production. Do not deploy this branch publicly or merge it as a production-ready feature.

## Verification boundary

CI can validate TypeScript, unit tests, and build output without a GPU. It cannot prove that a live Qwen model is loaded, reachable through a private tunnel, or returning valid responses. A live smoke test is still required when a GPU-backed endpoint is available.