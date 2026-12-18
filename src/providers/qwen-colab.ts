import type { NeonChatCompletion, NeonChatMessage, NeonChatOptions } from "./neon-ai-gateway.js";

export interface QwenColabConfig {
  readonly baseUrl: string;
  readonly token: string;
  readonly model: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

export class QwenColabError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "QwenColabError";
  }
}

/** Server-only OpenAI-compatible client for the temporary Qwen Colab bridge. */
export class QwenColabClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(config: QwenColabConfig) {
    let parsed: URL;
    try {
      parsed = new URL(config.baseUrl);
    } catch {
      throw new TypeError("Invalid Qwen Colab base URL.");
    }
    if (parsed.protocol !== "https:") {
      throw new TypeError("Qwen Colab endpoint must use HTTPS.");
    }
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new TypeError("Qwen Colab URL must not contain credentials, query, or fragment.");
    }
    if (!config.token.trim()) throw new TypeError("Qwen Colab token is required.");
    if (config.model !== "Qwen/Qwen3-4B") {
      throw new TypeError("Qwen Colab model must be Qwen/Qwen3-4B.");
    }

    const timeoutMs = config.timeoutMs ?? 60_000;
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 180_000) {
      throw new TypeError("Qwen Colab timeout must be between 1000 and 180000 ms.");
    }

    this.baseUrl = parsed.toString().replace(/\/+$/, "");
    this.token = config.token;
    this.model = config.model;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async chatCompletions(
    messages: readonly NeonChatMessage[],
    options: NeonChatOptions = {},
  ): Promise<NeonChatCompletion> {
    if (!Array.isArray(messages) || messages.length < 1 || messages.length > 20) {
      throw new TypeError("messages must contain between 1 and 20 entries.");
    }
    for (const message of messages) {
      if (
        !message ||
        !["system", "user", "assistant"].includes(message.role) ||
        typeof message.content !== "string" ||
        message.content.trim().length < 1 ||
        message.content.length > 4_000
      ) {
        throw new TypeError("Invalid chat message.");
      }
    }

    const maxTokens = options.maxTokens ?? 256;
    if (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > 512) {
      throw new TypeError("maxTokens must be an integer between 1 and 512.");
    }

    let response: Response;
    try {
      response = await this.fetchImpl(new URL("/v1/chat/completions", this.baseUrl), {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: this.model,
          messages,
          max_tokens: maxTokens,
          stream: false,
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new QwenColabError("Qwen Colab endpoint is unavailable.");
    }

    if (!response.ok) {
      throw new QwenColabError("Qwen Colab chat request failed.", response.status);
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new QwenColabError("Qwen Colab returned an invalid chat response.");
    }
    if (
      typeof payload !== "object" ||
      payload === null ||
      !("choices" in payload) ||
      !Array.isArray(payload.choices) ||
      typeof payload.choices[0]?.message?.content !== "string"
    ) {
      throw new QwenColabError("Qwen Colab returned an invalid chat response.");
    }
    return payload as NeonChatCompletion;
  }
}
