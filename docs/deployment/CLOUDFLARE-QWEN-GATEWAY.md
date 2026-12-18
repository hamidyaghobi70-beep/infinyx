# INFINYX Qwen gateway on Cloudflare Workers

This is a small authenticated edge gateway. It does not host the Qwen model. It forwards bounded chat requests to the temporary HTTPS API running in the owner's Google Colab session.

## Cloudflare project settings

Create a **Workers** project connected to this repository (not a Pages static-site project).

- Repository: `hamidyaghobi70-beep/infinyx`
- Production branch: `integration/cloudflare-qwen-gateway` for the first validation; change to `main` only after review/merge.
- Root directory: `/` (repository root)
- Build command: leave empty
- Deploy command: `npx wrangler deploy --config cloudflare/wrangler.toml`

The repository's root application is Node.js/Express. Do not select an automatic Pages preset or attempt to deploy `src/server.ts` as a Worker. The dedicated Worker entry point is `cloudflare/worker/src/index.ts`.

## Required Worker secrets/variables

Set these in the Worker's Settings → Variables and Secrets. Store tokens as **Secrets**, never as plain variables:

- Secret `INFINYX_GATEWAY_TOKEN`: use the private value printed by the Colab bridge cell; this is the separate token for callers of the Cloudflare Worker.
- Variable `QWEN_UPSTREAM_URL`: the full HTTPS URL of the Colab bridge endpoint, ending in `/v1/chat/completions`.
- Secret `QWEN_UPSTREAM_TOKEN`: the other private value printed by the Colab bridge cell (the upstream API token).
- Variable `QWEN_MODEL_ID`: `Qwen/Qwen3-4B`.

Do not put any token in GitHub files, commit messages, screenshots, or chat messages. The Colab bridge cell generates two different random tokens: put `INFINYX_GATEWAY_TOKEN` into the Worker secret and the Node server's `INFINYX_QWEN_GATEWAY_TOKEN`; put `QWEN_UPSTREAM_TOKEN` into the Worker secret named `QWEN_UPSTREAM_TOKEN`.

## Routes

- `GET /health`: non-sensitive health status; does not prove that the model upstream is reachable.
- `POST /v1/chat/completions`: requires `Authorization: Bearer <INFINYX_GATEWAY_TOKEN>`; forwards only bounded text chat requests to the configured HTTPS upstream.

## Smoke test

After deployment and after the Colab API is running, send a small request from a trusted server-side environment. Never test with tokens pasted into a public URL or browser address bar. Expected response is an OpenAI-compatible `choices[0].message.content`.

## Important limitations

- Colab sessions are temporary and can stop. This gateway does not make Colab persistent or production-grade.
- No Cloudflare project is created by this repository commit. The owner must create/connect the project in the Cloudflare dashboard.
- The existing Express `/api/chat` route now supports an explicit `INFINYX_LLM_PROVIDER=qwen-http` selection through the Qwen HTTP provider adapter. Keep the default provider as `neon` unless the Qwen gateway and Colab bridge have both passed an end-to-end test. Configure `INFINYX_QWEN_GATEWAY_URL`, `INFINYX_QWEN_GATEWAY_TOKEN`, and `INFINYX_QWEN_MODEL_ID` in the Express server's private deployment environment. The gateway token must match the Worker's `INFINYX_GATEWAY_TOKEN` secret.
- Never route production traffic to a sleeping/disconnected Colab session. Use a persistent inference host for production.
