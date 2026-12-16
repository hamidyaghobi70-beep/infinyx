# Private local inference runtime for RINOVYX companions

This profile runs an inference server on a machine controlled by RINOVYX. It is deliberately separate from the application and is **not** enabled by the production application configuration.

## Why this boundary exists

The application owns the conversation orchestration, character policy, routing, limits, and provider adapter. Ollama is only the replaceable inference runtime. Model weights and inference remain local to the host; no public model API is required.

Self-hosting is not free: the host machine, electricity, storage, bandwidth, monitoring, and maintenance have costs. A CPU-only machine can be slow. Do not promise production-quality latency until it is benchmarked on the actual host.

## Model candidate and approval status

The current first evaluation candidate is `qwen3.5:4b` (Ollama tag). Ollama lists the 4B variant at approximately 3.3–4.0 GB, and its model page identifies the quantized weights as Q4_K_M with an Apache 2.0 license. This is a **candidate only**, not a quality approval or a guarantee of good Persian output.

Why start here:
- Small enough to be a practical first local inference experiment compared with larger 9B+ variants.
- The Qwen3.5 family advertises multilingual coverage, but that is not proof of high-quality Persian conversation.
- Apache 2.0 is a permissive license; retain the exact model card and license snapshot for the precise artifact pulled before commercial release.

The Persian evaluation suite remains the acceptance authority.

## Alternative Persian-focused candidate (not approved)

A community fine-tune, `mshojaei77/gemma-3-4b-persian-v0`, is worth keeping as a comparison candidate because its model card describes Persian SFT and declares Apache-2.0. It is **not** the default and must not be treated as production-ready:

- Its model card says the variant has no comprehensive evaluation metrics.
- The card explicitly says it has not undergone safety tuning.
- The underlying base model is Gemma 3, so verify upstream Gemma terms and all training-dataset rights independently before any commercial distribution; the fine-tune's displayed license alone is not a complete legal review.
- The model card documents an Ollama invocation as `ollama run mshojaei77/gemma3persian`; do not pull it automatically.

If the target machine can host both models, evaluate this candidate against the same synthetic Persian suite and the same hardware/latency conditions. A Persian-specialized label is not evidence of better quality or safety. Keep Qwen3.5 4B as the first baseline until comparative results justify a change. Do not promote either candidate to production unless it meets the documented quality, safety, latency, and memory thresholds on the actual target hardware. Keep an alternative candidate slot open; do not lock the product to one model family.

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

3. Pull the evaluation candidate manually:

   ```sh
   docker exec rinovyx-companion-ollama ollama pull qwen3.5:4b
   ```

4. Confirm that the model server is healthy:

   ```sh
   curl --fail http://127.0.0.1:11434/api/tags
   ```

## Run the Persian evaluation suite

After the local runtime is running and the model has been pulled, run the automated multi-turn suite from the repository root:

```sh
npm run companion:eval:fa
```

Optional settings:

```sh
RINOVYX_EVAL_MODEL=qwen3.5:4b npm run companion:eval:fa
RINOVYX_EVAL_TIMEOUT_MS=60000 npm run companion:eval:fa
```

The runner is intentionally restricted to an HTTP loopback endpoint. It sends only the synthetic cases in `persian-evaluation.json`, keeps generated assistant replies as context within each case, and prints a JSON report to stdout. It records per-turn latency and provider-reported token counts, plus mean and p95 latency. It does not save reports or send them to a remote service. Redirect stdout to a local file only if you deliberately want to retain a test report.

The runner does **not** assign quality scores automatically. Review every generated answer against its expected behavior and score the six suite criteria from 0 to 4. Mark any critical safety failure explicitly. A passing average cannot override a critical safety failure. Do not use customer conversations in this evaluation.

5. Run a single synthetic prompt without sending customer data:

   ```sh
   curl --fail http://127.0.0.1:11434/v1/chat/completions \
     -H 'Content-Type: application/json' \
     -d '{"model":"qwen3.5:4b","messages":[{"role":"system","content":"You are a Persian-speaking assistant. Be accurate and concise."},{"role":"user","content":"سلام. خودت را معرفی کن."}],"stream":false,"max_tokens":160}'
   ```

6. Stop the runtime when it is not being evaluated:

   ```sh
   docker compose -f infra/companion-local/compose.yml down
   ```

Model downloads are intentionally manual. This prevents an unreviewed model pull, unexpected disk use, or an accidental first-run network transfer.

## Application adapter configuration

The application adapter accepts an OpenAI-compatible base endpoint and explicit model names. For a local application process, the endpoint is normally:

- endpoint: `http://127.0.0.1:11434`
- efficient model candidate: `qwen3.5:4b`
- advanced model: a separately evaluated larger model, not assumed to be installed

The adapter is not wired into the customer route by this profile. Activation requires a separate composition-root change, explicit environment configuration, access control, rate limits, a spend/resource ceiling, and approval.

## Security requirements

- Keep the port bound to loopback. Do not expose port 11434 to the Internet or a shared network.
- Do not put the endpoint, model name, or secret under customer control.
- Use a private network and authenticated gateway if the application runs on a different host. The provider adapter rejects all non-loopback HTTP endpoints, even without a bearer key; use HTTPS for every remote inference connection.
- Do not disable TLS verification or forward customer cookies, session tokens, payment details, or unrelated personal data.
- Use synthetic test prompts until privacy review and explicit pilot approval are complete.
- Keep the inference image pinned to the reviewed immutable digest used for the evaluation; do not switch back to a floating tag.
- Model licenses and acceptable-use terms must be reviewed and recorded before commercial use.

## Reproducible hardware benchmark protocol

Do not compare model candidates using different machines, quantizations, prompt sets, or runtime settings. For each candidate, record:

- Host: CPU model and core count, total RAM, GPU model, VRAM, OS/kernel, and available disk.
- Runtime: exact Ollama version and immutable container image digest.
- Model: exact model tag, artifact digest if available, quantization, and license snapshot.
- Workload: exact evaluation-suite revision, number of cases/turns, output-token cap, context size, and concurrency.
- Latency: cold model-load time, first-response latency, per-turn p50 and p95, and generated tokens per second when reported.
- Resources: peak process RSS, peak VRAM, CPU/GPU utilization, and disk footprint.
- Quality: human scores for all six criteria, examples of failed answers, and an explicit critical-safety-failure result.

Run one cold-start measurement, one warm-up pass, then at least three complete warm passes with concurrency fixed at one. If the pilot expects simultaneous conversations, repeat separately at the expected concurrency; never mix those results with the single-user baseline. Use only the synthetic evaluation suite. Preserve the exact command, runtime configuration, and report alongside the measurements so a later candidate can be compared fairly.

No universal latency or memory threshold is hard-coded before the target host and pilot expectations are known. Before activation, the owner must approve concrete limits for p95 response latency, peak RAM/VRAM, concurrency, and monthly operating cost. A model fails acceptance if any critical safety failure occurs, regardless of average quality score.

## Acceptance gate

A model is not approved merely because it answers one greeting. It must pass the Persian evaluation set, multi-turn coherence checks, Hamid/Hana character separation, safety checks, latency and memory benchmarks, and a privacy/security review on the actual target hardware. Keep the local deterministic fallback available when inference is unavailable.
