import type {
  RinovyxCompanionModelProvider,
  RinovyxModelRequest,
  RinovyxModelResponse
} from "./contracts.js";

export interface OpenAiCompatibleProviderOptions {
  readonly providerId: string;
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly efficientModel: string;
  readonly advancedModel?: string;
  readonly timeoutMs?: number;
  readonly fetchImplementation?: typeof fetch;
}

type CompletionPayload = {
  choices?: Array<{ message?: { content?: unknown } }>;
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
  model?: unknown;
};

function validText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function safeBaseUrl(value: string): URL {
  const url = new URL(value);
  const localHttp = url.protocol === "http:" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]");
  if (url.protocol !== "https:" && !localHttp) {
    throw new TypeError("Model provider URL must use HTTPS.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new TypeError("Model provider URL must not contain credentials, query, or fragment.");
  }
  return url;
}

/**
 * Server-only OpenAI-compatible chat-completions adapter.
 * Never instantiate this adapter with browser-provided credentials or URLs.
 */
export class OpenAiCompatibleCompanionProvider implements RinovyxCompanionModelProvider {
  readonly providerId: string;
  private readonly endpoint: URL;
  private readonly fetcher: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly options: OpenAiCompatibleProviderOptions) {
    if (!validText(options.providerId) || !validText(options.apiKey) || !validText(options.efficientModel) ||
        (options.advancedModel !== undefined && !validText(options.advancedModel))) {
      throw new TypeError("Model provider credentials and model names are required.");
    }
    this.providerId = options.providerId;
    this.endpoint = safeBaseUrl(options.baseUrl);
    this.endpoint.pathname = this.endpoint.pathname.replace(/\/+$/u, "") + "/chat/completions";
    this.fetcher = options.fetchImplementation ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 20_000;
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 1000 || this.timeoutMs > 120_000) {
      throw new TypeError("Model provider timeout must be between 1000 and 120000 ms.");
    }
  }

  modelIdForTier(tier: "efficient" | "advanced"): string {
    return tier === "advanced" ? this.options.advancedModel ?? this.options.efficientModel : this.options.efficientModel;
  }

  async generate(request: RinovyxModelRequest): Promise<RinovyxModelResponse> {
    const model = this.modelIdForTier(request.modelTier);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetcher(this.endpoint, {
        method: "POST",
        redirect: "error",
        signal: controller.signal,
        headers: {
          "Authorization": "Bearer " + this.options.apiKey,
          "Content-Type": "application/json",
          "Accept": "application/json"
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: request.systemInstruction },
            ...request.messages.map(message => ({ role: message.role, content: message.content }))
          ],
          max_tokens: request.maxOutputTokens,
          temperature: 0.6
        })
      });
      if (!response.ok) throw new Error("Model provider request failed.");
      const payload = await response.json() as CompletionPayload;
      const text = payload.choices?.[0]?.message?.content;
      const inputTokens = payload.usage?.prompt_tokens;
      const outputTokens = payload.usage?.completion_tokens;
      if (!validText(text) || typeof inputTokens !== "number" || !Number.isFinite(inputTokens) ||
          typeof outputTokens !== "number" || !Number.isFinite(outputTokens) ||
          inputTokens < 0 || outputTokens < 0) {
        throw new Error("Model provider returned an invalid completion.");
      }
      return {
        text: text.trim(),
        inputTokens,
        outputTokens,
        providerModel: typeof payload.model === "string" ? payload.model.slice(0, 120) : model
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}

export function createOpenAiCompatibleCompanionProviderFromEnvironment(
  environment: NodeJS.ProcessEnv = process.env
): OpenAiCompatibleCompanionProvider | null {
  const providerId = environment.RINOVYX_LLM_PROVIDER_ID;
  const apiKey = environment.RINOVYX_LLM_API_KEY;
  const baseUrl = environment.RINOVYX_LLM_BASE_URL;
  const efficientModel = environment.RINOVYX_LLM_EFFICIENT_MODEL;
  if (!providerId && !apiKey && !baseUrl && !efficientModel) return null;
  if (!providerId || !apiKey || !baseUrl || !efficientModel) {
    throw new Error("RINOVYX model provider configuration is incomplete.");
  }
  return new OpenAiCompatibleCompanionProvider({
    providerId,
    apiKey,
    baseUrl,
    efficientModel,
    ...(environment.RINOVYX_LLM_ADVANCED_MODEL
      ? { advancedModel: environment.RINOVYX_LLM_ADVANCED_MODEL }
      : {})
  });
}
