export type NeonChatRole = "system" | "user" | "assistant";

export interface NeonChatMessage {
  readonly role: NeonChatRole;
  readonly content: string;
}

export interface NeonGatewayModel {
  readonly id: string;
  readonly enabled?: boolean;
}

export interface NeonGatewayConfig {
  readonly baseUrl: string;
  readonly token: string;
  readonly model: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

export interface NeonChatOptions {
  readonly maxTokens?: number;
  readonly temperature?: number;
}

export interface NeonChatCompletion {
  readonly id?: string;
  readonly model?: string;
  readonly choices: readonly {
    readonly index?: number;
    readonly message: {
      readonly role: string;
      readonly content: string;
    };
    readonly finish_reason?: string | null;
  }[];
}

export class NeonAiGatewayError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "NeonAiGatewayError";
  }
}

/**
 * Small server-side client for the branch-scoped Neon AI Gateway.
 * Keep the token in server environment variables; never expose this client
 * to browser/mobile code.
 */
export class NeonAiGatewayClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(config: NeonGatewayConfig) {
    let parsed: URL;
    try {
      parsed = new URL(config.baseUrl);
    } catch {
      throw new TypeError("Invalid Neon AI Gateway base URL.");
    }

    if (parsed.protocol !== "https:") {
      throw new TypeError("Neon AI Gateway must use HTTPS.");
    }
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new TypeError("Neon AI Gateway URL must not contain credentials, query, or fragment.");
    }
    if (!config.token.trim()) {
      throw new TypeError("Neon AI Gateway token is required.");
    }
    if (!config.model.trim()) {
      throw new TypeError("Neon AI Gateway model ID is required.");
    }

    const timeoutMs = config.timeoutMs ?? 30_000;
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 120_000) {
      throw new TypeError("Neon AI Gateway timeout must be between 1000 and 120000 ms.");
    }

    this.baseUrl = parsed.toString().replace(/\/+$/, "");
    this.token = config.token;
    this.model = config.model;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async listModels(): Promise<readonly NeonGatewayModel[]> {
    const response = await this.request("/v1/models", { method: "GET" });
    if (!response.ok) {
      throw new NeonAiGatewayError("Neon AI Gateway model catalog request failed.", response.status);
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new NeonAiGatewayError("Neon AI Gateway returned an invalid model catalog.");
    }

    if (
      typeof payload !== "object" ||
      payload === null ||
      !("data" in payload) ||
      !Array.isArray(payload.data)
    ) {
      throw new NeonAiGatewayError("Neon AI Gateway returned an invalid model catalog.");
    }

    return payload.data.filter(
      (entry: unknown): entry is NeonGatewayModel =>
        typeof entry === "object" &&
        entry !== null &&
        "id" in entry &&
        typeof entry.id === "string",
    );
  }

  async assertModelEnabled(): Promise<void> {
    const models = await this.listModels();
    const selected = models.find((entry) => entry.id === this.model);
    if (!selected || selected.enabled !== true) {
      throw new NeonAiGatewayError(
        "Configured model is not enabled in this Neon branch's AI Gateway catalog.",
      );
    }
  }

  async chatCompletions(
    messages: readonly NeonChatMessage[],
    options: NeonChatOptions = {},
  ): Promise<NeonChatCompletion> {
    validateMessages(messages);

    if (
      options.maxTokens !== undefined &&
      (!Number.isInteger(options.maxTokens) || options.maxTokens < 1 || options.maxTokens > 8192)
    ) {
      throw new TypeError("maxTokens must be an integer between 1 and 8192.");
    }
    if (
      options.temperature !== undefined &&
      (!Number.isFinite(options.temperature) || options.temperature < 0 || options.temperature > 2)
    ) {
      throw new TypeError("temperature must be between 0 and 2.");
    }

    const body = {
      model: this.model,
      messages,
      stream: false,
      ...(options.maxTokens === undefined ? {} : { max_tokens: options.maxTokens }),
      ...(options.temperature === undefined ? {} : { temperature: options.temperature }),
    };

    const response = await this.request("/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      throw new NeonAiGatewayError("Neon AI Gateway chat request failed.", response.status);
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new NeonAiGatewayError("Neon AI Gateway returned an invalid chat response.");
    }

    if (
      typeof payload !== "object" ||
      payload === null ||
      !("choices" in payload) ||
      !Array.isArray(payload.choices)
    ) {
      throw new NeonAiGatewayError("Neon AI Gateway returned an invalid chat response.");
    }

    return payload as NeonChatCompletion;
  }

  private request(path: string, init: RequestInit): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${this.token}`);
    return this.fetchImpl(new URL(path, this.baseUrl), {
      ...init,
      headers,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
  }
}

function validateMessages(messages: readonly NeonChatMessage[]): void {
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 50) {
    throw new TypeError("messages must contain between 1 and 50 entries.");
  }

  for (const message of messages) {
    if (
      !message ||
      !["system", "user", "assistant"].includes(message.role) ||
      typeof message.content !== "string" ||
      message.content.length < 1 ||
      message.content.length > 32_000
    ) {
      throw new TypeError("Invalid chat message.");
    }
  }
}
