import type { ModelCompletionRequest, ModelPort } from "./model-port.js";

interface OpenAiCompatibleModelPortOptions {
  readonly endpoint: string;
  readonly model: string;
  readonly apiKey: string;
  readonly fetchImplementation?: typeof fetch;
}

function readProviderContent(value: unknown): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Model provider returned an invalid response.");
  }
  const choices = (value as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length !== 1) {
    throw new Error("Model provider returned an invalid response.");
  }
  const first = choices[0];
  if (!first || typeof first !== "object" || Array.isArray(first)) {
    throw new Error("Model provider returned an invalid response.");
  }
  const message = (first as { message?: unknown }).message;
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    throw new Error("Model provider returned an invalid response.");
  }
  const content = (message as { content?: unknown }).content;
  if (typeof content !== "string" || !content.trim() || content.length > 16_000) {
    throw new Error("Model provider returned an invalid response.");
  }
  return content;
}

async function readBoundedResponseBody(response: Response, maximumBytes: number): Promise<string> {
  const declaredLength = response.headers.get("content-length");
  if (declaredLength && /^\\d+$/u.test(declaredLength) && Number(declaredLength) > maximumBytes) {
    throw new Error("Model provider response exceeded the configured limit.");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Model provider returned an empty response.");
  const decoder = new TextDecoder();
  let totalBytes = 0;
  let content = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      totalBytes += chunk.value.byteLength;
      if (totalBytes > maximumBytes) {
        await reader.cancel();
        throw new Error("Model provider response exceeded the configured limit.");
      }
      content += decoder.decode(chunk.value, { stream: true });
    }
    return content + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

/**
 * OpenAI-compatible transport adapter. It is opt-in and reads credentials only
 * from server environment variables; no provider is contacted when unconfigured.
 */
export class OpenAiCompatibleModelPort implements ModelPort {
  private readonly endpoint: URL;
  private readonly model: string;
  private readonly apiKey: string;
  private readonly fetchImplementation: typeof fetch;

  constructor(options: OpenAiCompatibleModelPortOptions) {
    let endpoint: URL;
    try {
      endpoint = new URL(options.endpoint);
    } catch {
      throw new TypeError("The model endpoint must be a valid HTTPS URL.");
    }
    if (endpoint.protocol !== "https:") {
      throw new TypeError("The model endpoint must be a valid HTTPS URL.");
    }
    if (endpoint.username || endpoint.password || endpoint.hash || endpoint.search ||
        !options.model.trim() || options.model.length > 160 ||
        !options.apiKey.trim() || options.apiKey.length > 4096) {
      throw new TypeError("The model provider configuration is invalid.");
    }
    this.endpoint = endpoint;
    this.model = options.model.trim();
    this.apiKey = options.apiKey.trim();
    this.fetchImplementation = options.fetchImplementation ?? fetch;
  }

  async complete(request: ModelCompletionRequest): Promise<string> {
    if (request.signal.aborted || Date.now() >= request.deadlineAt) {
      throw new Error("Model request deadline elapsed.");
    }
    const remainingMs = request.deadlineAt - Date.now();
    const controller = new AbortController();
    const abortFromCaller = (): void => controller.abort(request.signal.reason);
    request.signal.addEventListener("abort", abortFromCaller, { once: true });
    if (request.signal.aborted) controller.abort(request.signal.reason);
    const timeout = setTimeout(() => controller.abort("deadline_exceeded"), remainingMs);
    try {
      const response = await this.fetchImplementation(this.endpoint, {
        method: "POST",
        redirect: "error",
        headers: {
          authorization: "Bearer " + this.apiKey,
          "content-type": "application/json",
          accept: "application/json"
        },
        body: JSON.stringify({
          model: this.model,
          messages: [
            ...(request.systemPrompt ? [{ role: "system", content: request.systemPrompt }] : []),
            { role: "user", content: request.prompt }
          ],
          temperature: 0.75,
          max_tokens: Math.min(Math.max(request.maxOutputTokens ?? 900, 1), 1200),
          response_format: { type: "json_object" }
        }),
        signal: controller.signal
      });
      if (!response.ok) {
        // Do not expose provider response bodies, which may contain sensitive diagnostics.
        throw new Error("Model provider request failed with status " + response.status + ".");
      }
      const contentType = response.headers.get("content-type") ?? "";
      if (!/^application\\/(?:json|[a-z0-9.+-]+\\+json)(?:\\s*;|$)/iu.test(contentType)) {
        throw new Error("Model provider returned an unsupported content type.");
      }
      const responseBody = await readBoundedResponseBody(response, 64_000);
      const payload: unknown = JSON.parse(responseBody);
      return readProviderContent(payload);
    } finally {
      clearTimeout(timeout);
      request.signal.removeEventListener("abort", abortFromCaller);
    }
  }
}

export function createConfiguredMarketingModelPort(
  environment: NodeJS.ProcessEnv = process.env
): ModelPort | undefined {
  if (environment.RINOVYX_MARKETING_MODEL_ENABLED !== "true") return undefined;
  const endpoint = environment.RINOVYX_MARKETING_MODEL_URL?.trim();
  const model = environment.RINOVYX_MARKETING_MODEL_NAME?.trim();
  const apiKey = environment.RINOVYX_MARKETING_MODEL_API_KEY?.trim();
  if (!endpoint || !model || !apiKey) {
    throw new Error("RINOVYX marketing model configuration is incomplete.");
  }
  return new OpenAiCompatibleModelPort({ endpoint, model, apiKey });
}
