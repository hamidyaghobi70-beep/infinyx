# Qwen model integration through Neon AI Gateway

Status: provider clients and a protected-by-configuration `/api/chat` route exist on the integration branch. Live connectivity and model availability are unverified. The current JWT verifier is an isolated integration stub, not the platform's production identity or tenant-authorization system. This branch is NOT production-ready and must not be deployed publicly until the identity integration gate in `RINOVYX-AUTH-INTEGRATION-GATE.md` is satisfied.

## Target architecture

- Gateway: Neon AI Gateway, scoped to the Neon branch used by the INFINYX environment.
- API: OpenAI-compatible Chat Completions.
- Preferred model: the exact Qwen3-4B model ID, but only if it appears as enabled in this branch's `GET /v1/models` response.
- Fallback: retain the currently configured T4 provider until a Qwen request passes the smoke test. Neon AI Gateway does not provide an automatic model fallback; application-level fallback must be explicit.

Neon AI Gateway serves models from its catalog through a branch-specific endpoint. The catalog is the source of truth: do not assume that a model name or provider alias is available merely because it exists elsewhere.

## Required server-side configuration

Use deployment secrets / environment variables. Never commit actual values:

| Variable | Purpose |
| --- | --- |
| `NEON_AI_GATEWAY_BASE_URL` | Branch-specific Neon AI Gateway base URL |
| `NEON_AI_GATEWAY_TOKEN` | Secret credential with permission to invoke the gateway |
| `INFINYX_LLM_MODEL` | Exact enabled model ID returned by the gateway catalog |
| `INFINYX_LLM_TIMEOUT_MS` | Finite request timeout bounded by server policy |
| `INFINYX_LLM_PROVIDER` | Set to `neon-ai-gateway` when this adapter is active |

Do not confuse `NEON_MIGRATION_TEST_DATABASE_URL` with the AI Gateway token or endpoint. The repository's existing Neon migration workflow uses a database connection string only for schema migration validation; it does not call language models.

## Catalog discovery and request contract

Before enabling a model, the server-side integration should:

1. Request `GET {NEON_AI_GATEWAY_BASE_URL}/v1/models` with `Authorization: Bearer {NEON_AI_GATEWAY_TOKEN}`.
2. Select only a catalog entry whose `id` exactly matches the configured model and whose `enabled` value is true.
3. If Qwen3-4B is absent or disabled, fail closed with a clear configuration status. Do not silently substitute another model.
4. Send requests to `POST {NEON_AI_GATEWAY_BASE_URL}/v1/chat/completions` using the same bearer token.

The request body should contain the selected `model`, validated `messages`, and explicitly bounded generation parameters. Keep streaming disabled until the application's streaming path is implemented and tested. Send Qwen-specific options only if the gateway documents support for them.

## Required safeguards

1. Keep the token exclusively on the server; never expose it to browser or mobile clients.
2. Never commit credentials, endpoint tokens, or real environment values.
3. Validate message roles, content types, message count, and request size before forwarding.
4. Enforce finite timeouts, bounded retries, and exponential backoff for transient failures; respect gateway retry headers.
5. Restrict the base URL to the configured Neon branch endpoint. Never accept a caller-supplied URL.
6. Redact authorization headers, tokens, and sensitive prompt content from logs.
7. Apply verified platform identity, database-backed active tenant membership, role authorization, and rate limits before forwarding requests. The current JWT stub does not establish these conditions; do not treat a signed `tenant_id` claim as proof of tenant membership.
8. Treat gateway rate limits, disabled models, credit exhaustion, and upstream errors as distinct normalized error states.
9. Keep T4 as an explicit fallback until Qwen passes live health and functional checks. Do not silently switch models.

## Neon environment and validation

The repository already contains `.github/workflows/rinovyx-neon-migration-validation.yml`. It is a manually dispatched, guarded workflow for validating database migrations against a disposable Neon validation database. It is not an LLM inference test and its database secret must not be reused as an AI Gateway credential.

Use a separate non-production Neon branch for application/model integration tests. Keep production credentials and data isolated. Verify the gateway model catalog and make one minimal non-sensitive smoke request before running application tests.

Neon AI Gateway availability depends on the Neon project's region and the account's AI Gateway credit/model access. Confirm the branch's endpoint and model's `enabled` status rather than assuming access.

## Activation checklist

- [ ] Confirm the INFINYX test environment is linked to the intended Neon branch.
- [ ] Confirm the branch-specific `NEON_AI_GATEWAY_BASE_URL` and `NEON_AI_GATEWAY_TOKEN` exist in deployment secrets; do not paste the token into GitHub issues or source files.
- [ ] Query `/v1/models` and confirm the exact Qwen3-4B ID is enabled. If it is not present, stop and choose an explicitly available model only after reviewing the catalog.
- [x] Implement the server-side adapter and authenticated `/api/chat` route on the integration branch.
- [x] Add mocked tests for catalog selection, request mapping, HTTPS enforcement, disabled-model rejection, and message validation.
- [ ] Run typecheck, unit tests, and a non-production Neon smoke test.
- [ ] Switch the primary model only after a successful live response; retain T4 fallback during rollout.

## Current repository status

The integration branch includes provider clients, `/api/chat`, a health endpoint, a fail-closed JWT verifier, request rate limiting, an environment template, and unit tests. The JWT verifier only validates RS256 signature and basic `iss`/`aud`/`sub`/`tenant_id`/time claims; it does not resolve an internal user, check an active membership, enforce a tenant role, or establish database RLS context. The active platform strategy document explicitly marks complete authentication, global authorization, and tenant isolation as not yet implemented. Therefore this route is suitable only for isolated integration testing with synthetic identities, not public or production use. See `RINOVYX-AUTH-INTEGRATION-GATE.md`.

## Upstream references

- Neon AI Gateway overview: https://neon.com/docs/ai-gateway
- Neon AI Gateway model catalog and `/v1/models`: https://neon.com/docs/ai-gateway/models
- Neon AI Gateway quickstart: https://neon.com/docs/ai-gateway/get-started
- Qwen3-4B model card: https://huggingface.co/Qwen/Qwen3-4B
