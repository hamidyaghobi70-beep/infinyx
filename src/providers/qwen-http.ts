import type { NeonChatCompletion, NeonChatMessage, NeonChatOptions } from "./neon-ai-gateway.js";

export interface QwenHttpConfig {
  readonly gatewayUrl: string;
  readonly token: string;
  readonly model: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

export class QwenHttpProviderError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "QwenHttpProviderError";
  }
}

/** Server-side client for the authenticated INFINYX Cloudflare Qwen gateway. */
export class QwenHttpProviderClient {
  private readonly url: URL;
  private readonly token: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(config: QwenHttpConfig) {
    let url: URL;
    try { url = new URL(config.gatewayUrl); } catch { throw new TypeError("Invalid Qwen gateway URL."); }
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
      throw new TypeError("Qwen gateway must be an HTTPS URL without credentials, query, or fragment.");
    }
    if (!config.token.trim() || !config.model.trim()) throw new TypeError("Qwen gateway token and model are required.");
    const timeoutMs = config.timeoutMs ?? 90_000;
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 120_000) {
      throw new TypeError("Qwen gateway timeout must be between 1000 and 120000 ms.");
    }
    this.url = url;
    this.token = config.token;
    this.model = config.model;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async chatCompletions(messages: readonly NeonChatMessage[], options: NeonChatOptions = {}): Promise<NeonChatCompletion> {
    if (!Array.isArray(messages) || messages.length < 1 || messages.length > 20 ||
        messages.some((m) => !m || !["system", "user", "assistant"].includes(m.role) ||
          typeof m.content !== "string" || !m.content.trim() || m.content.length > 4_000)) {
      throw new TypeError("Invalid Qwen chat messages.");
    }
    const maxTokens = options.maxTokens ?? 256;
    if (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > 512) {
      throw new TypeError("Qwen maxTokens must be between 1 and 512.");
    }
    let response: Response;
    try {
      response = await this.fetchImpl(this.url, {
        method: "POST",
        headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
        body: JSON.stringify({ model: this.model, messages, max_tokens: maxTokens }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new QwenHttpProviderError("Qwen gateway request failed.");
    }
    if (!response.ok) throw new QwenHttpProviderError("Qwen gateway rejected the request.", response.status);
    let payload: unknown;
    try { payload = await response.json(); } catch { throw new QwenHttpProviderError("Qwen gateway returned invalid JSON."); }
    if (typeof payload !== "object" || payload === null || !("choices" in payload) ||
        !Array.isArray(payload.choices) || payload.choices.length < 1) {
      throw new QwenHttpProviderError("Qwen gateway returned an invalid completion.");
    }
    const first = payload.choices[0];
    if (typeof first !== "object" || first === null || !("message" in first) ||
        typeof first.message !== "object" || first.message === null ||
        !("content" in first.message) || typeof first.message.content !== "string") {
      throw new QwenHttpProviderError("Qwen gateway returned an invalid completion.");
    }
    return payload as NeonChatCompletion;
  }
}
