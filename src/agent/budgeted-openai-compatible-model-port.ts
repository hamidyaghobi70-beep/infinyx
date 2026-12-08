import type { ModelCompletionRequest, ModelPort } from "./model-port.js";

export interface OpenAICompatibleModelPortOptions {
  readonly endpoint: string;
  readonly apiKey: string;
  readonly model: string;
  readonly timeoutMs: number;
  readonly maxInputTokens: number;
  readonly maxOutputTokens: number;
  readonly maxRequestsPerDay: number;
  readonly maxTotalTokensPerDay: number;
  /**
   * Must count provider-serialized input, including chat/message framing and
   * template overhead, using the exact tokenizer/version for this model.
   * Counting prompt text alone is insufficient.
   */
  readonly countInputTokens: (providerSerializedInput: string, model: string) => number;
  readonly allowedHosts: readonly string[];
  readonly maxPromptBytes?: number;
  readonly maxResponseBytes?: number;
  readonly fetchImpl?: typeof fetch;
}

export class ModelBudgetExceededError extends Error {
  readonly code = "MODEL_BUDGET_EXCEEDED";
  constructor() {
    super("The local model request or token budget has been exhausted.");
    this.name = "ModelBudgetExceededError";
  }
}

export class ModelProviderResponseError extends Error {
  readonly code = "MODEL_PROVIDER_RESPONSE_INVALID";
  constructor() {
    super("The model provider returned an invalid or incomplete response.");
    this.name = "ModelProviderResponseError";
  }
}

const DEFAULT_MAX_RESPONSE_BYTES = 64 * 1024;

/**
 * Optional OpenAI-compatible adapter. It is inert unless explicitly
 * constructed with credentials by the host application.
 *
 * Budgets are process-local and are not a durable financial ledger.
 */
export class BudgetedOpenAICompatibleModelPort implements ModelPort {
  private readonly fetchImpl: typeof fetch;
  private readonly endpoint: URL;
  private inFlight = 0;
  private readonly budgets = new Map<string, {
    requests: number; consumedTokens: number; reservedTokens: number; inFlight: number;
  }>();

  constructor(private readonly options: OpenAICompatibleModelPortOptions) {
    this.endpoint = new URL(options.endpoint);
    const maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    if (this.endpoint.protocol !== "https:" ||
        this.endpoint.username || this.endpoint.password ||
        this.endpoint.hash || this.endpoint.search ||
        !options.apiKey.trim() || !options.model.trim() ||
        typeof options.countInputTokens !== "function" ||
        !Array.isArray(options.allowedHosts) || options.allowedHosts.length === 0 ||
        !options.allowedHosts.includes(this.endpoint.hostname.toLowerCase()) ||
        !Number.isInteger(options.maxPromptBytes ?? 64 * 1024) ||
        (options.maxPromptBytes ?? 64 * 1024) < 1 || (options.maxPromptBytes ?? 64 * 1024) > 256 * 1024 ||
        !Number.isInteger(options.timeoutMs) || options.timeoutMs < 500 || options.timeoutMs > 30_000 ||
        !Number.isInteger(options.maxInputTokens) || options.maxInputTokens < 1 || options.maxInputTokens > 4096 ||
        !Number.isInteger(options.maxOutputTokens) || options.maxOutputTokens < 1 || options.maxOutputTokens > 2048 ||
        !Number.isInteger(options.maxRequestsPerDay) || options.maxRequestsPerDay < 1 ||
        !Number.isInteger(options.maxTotalTokensPerDay) || options.maxTotalTokensPerDay < options.maxInputTokens + options.maxOutputTokens ||
        !Number.isInteger(maxResponseBytes) || maxResponseBytes < 1024 || maxResponseBytes > 1024 * 1024) {
      throw new TypeError("Invalid model provider configuration.");
    }
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async complete(request: ModelCompletionRequest): Promise<string> {
    if (new TextEncoder().encode(request.prompt).byteLength > (this.options.maxPromptBytes ?? 64 * 1024)) {
      throw new TypeError("Model prompt exceeds the configured byte-size limit.");
    }
    const messages = [{ role: "user", content: request.prompt }];
    const providerSerializedInput = JSON.stringify(messages);
    const inputTokens = this.options.countInputTokens(providerSerializedInput, this.options.model);
    if (!Number.isInteger(inputTokens) || inputTokens < 1 || inputTokens > this.options.maxInputTokens) {
      throw new TypeError("Model prompt exceeds the configured input-token limit.");
    }
    if (!Number.isFinite(request.deadlineAt) || request.signal.aborted || Date.now() >= request.deadlineAt) {
      throw new DOMException("Model request deadline exceeded.", "AbortError");
    }
    if (request.maxOutputTokens !== undefined &&
        (!Number.isInteger(request.maxOutputTokens) || request.maxOutputTokens < 1)) {
      throw new TypeError("Invalid per-request output token limit.");
    }
    const budget = this.currentBudget();
    const requestedOutput = Math.min(
      this.options.maxOutputTokens,
      request.maxOutputTokens ?? this.options.maxOutputTokens
    );
    if (this.inFlight >= 2 ||
        budget.requests >= this.options.maxRequestsPerDay ||
        budget.consumedTokens + budget.reservedTokens + inputTokens + requestedOutput > this.options.maxTotalTokensPerDay) {
      throw new ModelBudgetExceededError();
    }

    budget.requests += 1;
    budget.reservedTokens += inputTokens + requestedOutput;
    budget.inFlight += 1;
    this.inFlight += 1;
    const controller = new AbortController();
    const abortFromCaller = () => controller.abort(request.signal.reason);
    request.signal.addEventListener("abort", abortFromCaller, { once: true });
    const remaining = Math.max(1, Math.min(this.options.timeoutMs, request.deadlineAt - Date.now()));
    const timeout = setTimeout(() => controller.abort(new Error("Model provider timeout.")), remaining);
    let dispatchAttempted = false;
    let usageSettled = false;

    try {
      dispatchAttempted = true;
      const response = await this.fetchImpl(this.endpoint, {
        method: "POST",
        redirect: "error",
        headers: {
          "Authorization": "Bearer " + this.options.apiKey,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: this.options.model,
          messages,
          max_tokens: requestedOutput,
          temperature: 0.2
        }),
        signal: controller.signal
      });
      if (controller.signal.aborted || Date.now() >= request.deadlineAt) {
        throw new DOMException("Model request deadline exceeded.", "AbortError");
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new ModelProviderResponseError();
      }
      const payload = await this.readBoundedJson(response, this.options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES);
      if (controller.signal.aborted || Date.now() >= request.deadlineAt) {
        throw new DOMException("Model request deadline exceeded.", "AbortError");
      }
      if (!payload || typeof payload !== "object") throw new ModelProviderResponseError();
      const root = payload as Record<string, unknown>;
      const choices = root.choices;
      const usage = root.usage;
      if (!Array.isArray(choices) || !choices[0] || typeof choices[0] !== "object" ||
          !usage || typeof usage !== "object") throw new ModelProviderResponseError();
      const message = (choices[0] as Record<string, unknown>).message;
      const promptTokens = (usage as Record<string, unknown>).prompt_tokens;
      const completionTokens = (usage as Record<string, unknown>).completion_tokens;
      if (!message || typeof message !== "object" ||
          typeof (message as Record<string, unknown>).content !== "string" ||
          !Number.isInteger(promptTokens) || (promptTokens as number) < 1 ||
          (promptTokens as number) > inputTokens ||
          !Number.isInteger(completionTokens) || (completionTokens as number) < 1 ||
          (completionTokens as number) > requestedOutput ||
          (promptTokens as number) + (completionTokens as number) > this.options.maxTotalTokensPerDay) {
        throw new ModelProviderResponseError();
      }
      const output = ((message as Record<string, unknown>).content as string).trim();
      if (!output || output.length > 12_000) throw new ModelProviderResponseError();
      budget.consumedTokens += (promptTokens as number) + (completionTokens as number);
      usageSettled = true;
      return output;
    } finally {
      clearTimeout(timeout);
      request.signal.removeEventListener("abort", abortFromCaller);
      if (dispatchAttempted && !usageSettled) {
        budget.consumedTokens += inputTokens + requestedOutput;
      }
      budget.reservedTokens -= inputTokens + requestedOutput;
      budget.inFlight -= 1;
      this.inFlight -= 1;
    }
  }

  private async readBoundedJson(response: Response, maxBytes: number): Promise<unknown> {
    const declaredLength = response.headers.get("content-length");
    if (declaredLength && Number(declaredLength) > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw new ModelProviderResponseError();
    }
    if (!response.body) throw new ModelProviderResponseError();
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new ModelProviderResponseError();
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    try {
      return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    } catch {
      throw new ModelProviderResponseError();
    }
  }

  private currentBudget(): { requests: number; consumedTokens: number; reservedTokens: number; inFlight: number } {
    const currentDay = new Date().toISOString().slice(0, 10);
    let budget = this.budgets.get(currentDay);
    if (!budget) {
      budget = { requests: 0, consumedTokens: 0, reservedTokens: 0, inFlight: 0 };
      this.budgets.set(currentDay, budget);
    }
    for (const [day, oldBudget] of this.budgets) {
      if (day !== currentDay && oldBudget.inFlight === 0) this.budgets.delete(day);
    }
    return budget;
  }
}
