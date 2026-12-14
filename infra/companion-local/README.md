# Private local inference runtime for RINOVYX companions

This profile runs an inference server on a machine controlled by RINOVYX. It is deliberately separate from the application and is **not** enabled by the production application configuration.

## Why this boundary exists

The application owns the conversation orchestration, character policy, routing, limits, and provider adapter. Ollama is only the replaceable inference runtime. Model weights and inference remain local to the host; no public model API is required.

Self-hosting is not free: the host machine, electricity, storage, bandwidth, monitoring, and maintenance have costs. A CPU-only machine can be slow. Do not promise production-quality latency until it is benchmarked on the actual host.

## Start locally

Requirements: Docker Engine with Compose v2 and enough free disk/RAM for the selected model. Before starting, set `OLLAMA_IMAGE` to an Ollama image pinned to a reviewed immutable digest; the Compose file intentionally refuses to use a floating `latest` tag.

1. Set the reviewed image digest in your shell (replace the placeholder with the digest you have verified and approved):

   ```sh
   export OLLAMA_IMAGE='ollama/ollama@sha256:REPLACE_WITH_REVIEWED_DIGEST'
   ```

2. From the repository root, start the private runtime:

   ```sh
   docker compose -f infra/companion-local/compose.yml up -d
   ```

3. Pull the initial candidate model:

   ```sh
   docker exec rinovyx-companion-ollama ollama pull qwen3:4b
   ```

4. Confirm that the model server is healthy:

   ```sh
   curl --fail http://127.0.0.1:11434/api/tags
   ```

5. Run a single synthetic prompt without sending customer data:

   ```sh
   curl --fail http://127.0.0.1:11434/v1/chat/completions \
     -H 'Content-Type: application/json' \
     -d '{"model":"qwen3:4b","messages":[{"role":"system","content":"You are a Persian-speaking assistant. Be accurate and concise."},{"role":"user","content":"سلام. خودت را معرفی کن."}],"stream":false,"max_tokens":160}'
   ```

6. Stop the runtime when it is not being evaluated:

   ```sh
   docker compose -f infra/companion-local/compose.yml down
   ```

Model downloads are intentionally manual. This prevents an unreviewed model pull, unexpected disk use, or an accidental first-run network transfer.

## Application adapter configuration

The application adapter accepts an OpenAI-compatible base endpoint and explicit model names. For a local application process, the endpoint is normally:

- endpoint: `http://127.0.0.1:11434`
- efficient model: `qwen3:4b`
- advanced model: a separately evaluated larger model, not assumed to be installed

The adapter is not wired into the customer route by this profile. Activation requires a separate composition-root change, explicit environment configuration, access control, rate limits, a spend/resource ceiling, and approval.

## Security requirements

- Keep the port bound to loopback. Do not expose port 11434 to the Internet or a shared network.
- Do not put the endpoint, model name, or secret under customer control.
- Use a private network and authenticated gateway if the application runs on a different host.
- Do not disable TLS verification or forward customer cookies, session tokens, payment details, or unrelated personal data.
- Use synthetic test prompts until privacy review and explicit pilot approval are complete.
- Pin the image to a reviewed version or digest before any shared or production deployment; the Compose default is for local evaluation only.
- Model licenses and acceptable-use terms must be reviewed and recorded before commercial use.

## Acceptance gate

A model is not approved merely because it answers one greeting. It must pass the Persian evaluation set, multi-turn coherence checks, Hamid/Hana character separation, safety checks, latency and memory benchmarks, and a privacy/security review on the actual target hardware. Keep the local deterministic fallback available when inference is unavailable.
