import type { ModelCompletionRequest, ModelPort } from "./model-port.js";

export interface OpenAiCompatibleModelPortOptions {
  readonly endpoint: string;
  readonly apiKey: string;
  readonly model: string;
  readonly requestTimeoutMs?: number;
  readonly maxOutputLength?: number;
  readonly fetchImpl?: typeof fetch;
}

export class ModelProviderRequestError extends Error {
  readonly code = "MODEL_PROVIDER_REQUEST_FAILED";

  constructor() {
    super("The configured model provider did not return a usable completion.");
    this.name = "ModelProviderRequestError";
  }
}

/**
 * OpenAI-compatible Chat Completions adapter. It is deliberately opt-in:
 * callers must supply an HTTPS endpoint, model name and secret at runtime.
 * Credentials and provider response bodies are never included in errors.
 */
export class OpenAiCompatibleModelPort implements ModelPort {
  private readonly endpoint: string;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly requestTimeoutMs: number;
  private readonly maxOutputLength: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: OpenAiCompatibleModelPortOptions) {
    const endpoint = new URL(options.endpoint);
    if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password ||
        endpoint.hash || endpoint.search) {
      throw new TypeError("Model provider endpoint must be a clean HTTPS URL.");
    }
    if (!options.apiKey.trim() || options.apiKey.length > 4096 ||
        !options.model.trim() || options.model.length > 128) {
      throw new TypeError("Model provider credentials and model are invalid.");
    }
    const timeout = options.requestTimeoutMs ?? 12_000;
    const outputLength = options.maxOutputLength ?? 8_000;
    if (!Number.isSafeInteger(timeout) || timeout < 500 || timeout > 60_000 ||
        !Number.isSafeInteger(outputLength) || outputLength < 64 || outputLength > 32_000) {
      throw new RangeError("Model provider limits are outside the permitted range.");
    }
    this.endpoint = endpoint.toString();
    this.apiKey = options.apiKey;
    this.model = options.model;
    this.requestTimeoutMs = timeout;
    this.maxOutputLength = outputLength;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async complete(request: ModelCompletionRequest): Promise<string> {
    if (typeof request.prompt !== "string" || !request.prompt.trim() ||
        request.prompt.length > 24_000 || !Number.isFinite(request.deadlineAt)) {
      throw new TypeError("Model completion request is invalid.");
    }
    const remaining = request.deadlineAt - Date.now();
    if (request.signal.aborted || remaining <= 0) {
      throw new ModelProviderRequestError();
    }

    const controller = new AbortController();
    const abort = () => controller.abort();
    request.signal.addEventListener("abort", abort, { once: true });
    const timeout = setTimeout(abort, Math.min(this.requestTimeoutMs, remaining));

    try {
      const response = await this.fetchImpl(this.endpoint, {
        method: "POST",
        redirect: "error",
        headers: {
          authorization: "Bearer " + this.apiKey,
          "content-type": "application/json"
        },
        body: JSON.stringify({
          model: this.model,
          temperature: 0.1,
          messages: [{ role: "user", content: request.prompt }]
        }),
        signal: controller.signal
      });
      if (!response.ok) throw new ModelProviderRequestError();

      const payload: unknown = await response.json();
      if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
        throw new ModelProviderRequestError();
      }
      const choices = (payload as Record<string, unknown>).choices;
      if (!Array.isArray(choices) || !choices[0] ||
          typeof choices[0] !== "object" || choices[0] === null) {
        throw new ModelProviderRequestError();
      }
      const message = (choices[0] as Record<string, unknown>).message;
      if (typeof message !== "object" || message === null || Array.isArray(message)) {
        throw new ModelProviderRequestError();
      }
      const content = (message as Record<string, unknown>).content;
      if (typeof content !== "string" || !content.trim() ||
          content.length > this.maxOutputLength || controller.signal.aborted ||
          Date.now() >= request.deadlineAt) {
        throw new ModelProviderRequestError();
      }
      return content.trim();
    } catch (error) {
      if (error instanceof ModelProviderRequestError) throw error;
      throw new ModelProviderRequestError();
    } finally {
      clearTimeout(timeout);
      request.signal.removeEventListener("abort", abort);
    }
  }
}
