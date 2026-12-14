import type {
  RinovyxCompanionModelProvider,
  RinovyxModelRequest,
  RinovyxModelResponse
} from "./contracts.js";

export interface OpenAiCompatibleProviderOptions {
  /** Explicitly configured endpoint; never read from customer input. */
  readonly endpoint: string;
  readonly modelByTier: Readonly<Record<RinovyxModelRequest["modelTier"], string>>;
  readonly apiKey?: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

type ChatCompletionPayload = {
  readonly choices?: readonly {
    readonly message?: { readonly content?: unknown };
  }[];
  readonly usage?: {
    readonly prompt_tokens?: unknown;
    readonly completion_tokens?: unknown;
  };
  readonly model?: unknown;
};

function tokenCount(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

const MAX_SYSTEM_INSTRUCTION_CHARS = 12_000;
const MAX_MESSAGES = 24;
const MAX_MESSAGE_CHARS = 8_000;
const MAX_TOTAL_INPUT_CHARS = 32_000;
const MAX_OUTPUT_TOKENS = 2_048;

function validateModelRequest(request: RinovyxModelRequest): void {
  if (request.modelTier !== "efficient" && request.modelTier !== "advanced") {
    throw new TypeError("Model tier is invalid.");
  }
  if (!Number.isSafeInteger(request.maxOutputTokens) || request.maxOutputTokens < 1 || request.maxOutputTokens > MAX_OUTPUT_TOKENS) {
    throw new TypeError(`Model output token limit must be between 1 and ${MAX_OUTPUT_TOKENS}.`);
  }
  if (typeof request.systemInstruction !== "string" || request.systemInstruction.length === 0 || request.systemInstruction.length > MAX_SYSTEM_INSTRUCTION_CHARS) {
    throw new TypeError("Model system instruction is empty or exceeds the size limit.");
  }
  if (!Array.isArray(request.messages) || request.messages.length === 0 || request.messages.length > MAX_MESSAGES) {
    throw new TypeError(`Model request must contain between 1 and ${MAX_MESSAGES} messages.`);
  }
  let totalInputChars = request.systemInstruction.length;
  for (const message of request.messages) {
    if ((message.role !== "user" && message.role !== "assistant") || typeof message.content !== "string" || message.content.length === 0 || message.content.length > MAX_MESSAGE_CHARS) {
      throw new TypeError("Model message is invalid or exceeds the per-message size limit.");
    }
    totalInputChars += message.content.length;
    if (totalInputChars > MAX_TOTAL_INPUT_CHARS) {
      throw new TypeError("Model request exceeds the total input size limit.");
    }
  }
}

async function readBoundedResponse(response: Response, maxBytes: number): Promise<string> {
  const declaredLength = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await response.body?.cancel();
    throw new Error("Model provider response exceeded the size limit.");
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new Error("Model provider response exceeded the size limit.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(combined);
}

function responseText(payload: ChatCompletionPayload): string {
  const value = payload.choices?.[0]?.message?.content;
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("Model provider returned an empty response.");
  }
  return value.trim();
}

/**
 * Adapter for an explicitly configured OpenAI-compatible inference endpoint.
 * It can target a private self-hosted runtime. It does nothing until injected
 * into the application's composition root.
 */
export class OpenAiCompatibleCompanionProvider implements RinovyxCompanionModelProvider {
  private readonly endpoint: string;
  private readonly options: OpenAiCompatibleProviderOptions;
  private readonly fetchImpl: typeof fetch;

  constructor(options: OpenAiCompatibleProviderOptions) {
    let endpoint: URL;
    try {
      endpoint = new URL(options.endpoint);
    } catch {
      throw new TypeError("A valid model endpoint is required.");
    }
    if (endpoint.protocol !== "http:" && endpoint.protocol !== "https:") {
      throw new TypeError("The model endpoint must use HTTP or HTTPS.");
    }
    if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
      throw new TypeError("The model endpoint must not contain credentials, query parameters, or fragments.");
    }
    const isLoopbackHost = endpoint.hostname === "localhost"
      || endpoint.hostname === "127.0.0.1"
      || endpoint.hostname === "[::1]";
    if (options.apiKey && endpoint.protocol !== "https:" && !isLoopbackHost) {
      throw new TypeError("Bearer credentials require HTTPS unless the endpoint is loopback.");
    }
    if (!options.modelByTier.efficient.trim() || !options.modelByTier.advanced.trim()) {
      throw new TypeError("Both model tiers must be configured.");
    }
    const timeoutMs = options.timeoutMs ?? 20_000;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 120_000) {
      throw new TypeError("Model timeout must be between 100 and 120000 milliseconds.");
    }
    this.endpoint = endpoint.toString().replace(/\/$/u, "");
    this.options = { ...options, timeoutMs };
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async generate(request: RinovyxModelRequest): Promise<RinovyxModelResponse> {
    validateModelRequest(request);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.options.timeoutMs);
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "Accept": "application/json"
      };
      if (this.options.apiKey) headers.Authorization = `Bearer ${this.options.apiKey}`;

      const response = await this.fetchImpl(`${this.endpoint}/v1/chat/completions`, {
        method: "POST",
        headers,
        signal: controller.signal,
        redirect: "error",
        body: JSON.stringify({
          model: this.options.modelByTier[request.modelTier],
          messages: [
            { role: "system", content: request.systemInstruction },
            ...request.messages.map(message => ({ role: message.role, content: message.content }))
          ],
          max_tokens: request.maxOutputTokens,
          temperature: 0.7
        })
      });
      if (!response.ok) {
        // Never expose response bodies, endpoint credentials, or provider internals.
        throw new Error(`Model provider request failed with status ${response.status}.`);
      }

      const responseBody = await readBoundedResponse(response, 1_048_576);
      let payload: ChatCompletionPayload;
      try {
        payload = JSON.parse(responseBody) as ChatCompletionPayload;
      } catch {
        throw new Error("Model provider returned an invalid response.");
      }
      return {
        text: responseText(payload),
        inputTokens: tokenCount(payload.usage?.prompt_tokens),
        outputTokens: tokenCount(payload.usage?.completion_tokens),
        providerModel: typeof payload.model === "string"
          ? payload.model.slice(0, 120)
          : this.options.modelByTier[request.modelTier]
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
