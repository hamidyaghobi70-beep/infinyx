import type { ModelCompletionRequest, ModelPort } from "./model-port.js";

export interface OpenAICompatibleModelPortOptions {
  readonly endpoint: string;
  readonly apiKey: string;
  readonly model: string;
  readonly timeoutMs: number;
  readonly maxOutputTokens: number;
  readonly maxRequestsPerDay: number;
  readonly maxOutputTokensPerDay: number;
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

/**
 * Optional OpenAI-compatible adapter. It is inert unless explicitly
 * constructed with credentials by the host application.
 *
 * Budgets are deliberately process-local. They are a defense-in-depth
 * ceiling, not a durable multi-instance billing ledger; production activation
 * must add shared persistent accounting before relying on a monetary cap.
 */
export class BudgetedOpenAICompatibleModelPort implements ModelPort {
  private readonly fetchImpl: typeof fetch;
  private readonly endpoint: URL;
  private day = "";
  private requestsToday = 0;
  private outputTokensToday = 0;
  private reservedOutputTokens = 0;
  private inFlight = 0;

  constructor(private readonly options: OpenAICompatibleModelPortOptions) {
    this.endpoint = new URL(options.endpoint);
    if (this.endpoint.protocol !== "https:" ||
        this.endpoint.username || this.endpoint.password ||
        this.endpoint.hash || this.endpoint.search ||
        !options.apiKey.trim() || !options.model.trim() ||
        !Number.isInteger(options.timeoutMs) || options.timeoutMs < 500 || options.timeoutMs > 30_000 ||
        !Number.isInteger(options.maxOutputTokens) || options.maxOutputTokens < 1 || options.maxOutputTokens > 2048 ||
        !Number.isInteger(options.maxRequestsPerDay) || options.maxRequestsPerDay < 1 ||
        !Number.isInteger(options.maxOutputTokensPerDay) || options.maxOutputTokensPerDay < options.maxOutputTokens) {
      throw new TypeError("Invalid model provider configuration.");
    }
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async complete(request: ModelCompletionRequest): Promise<string> {
    if (request.prompt.length === 0 || request.prompt.length > 12_000) {
      throw new TypeError("Model prompt exceeds the configured input boundary.");
    }
    if (request.signal.aborted || Date.now() >= request.deadlineAt) {
      throw new DOMException("Model request deadline exceeded.", "AbortError");
    }
    this.rotateDay();
    const requestedOutput = Math.min(
      this.options.maxOutputTokens,
      request.maxOutputTokens ?? this.options.maxOutputTokens
    );
    if (this.inFlight >= 2 ||
        this.requestsToday >= this.options.maxRequestsPerDay ||
        this.outputTokensToday + this.reservedOutputTokens + requestedOutput > this.options.maxOutputTokensPerDay) {
      throw new ModelBudgetExceededError();
    }

    this.requestsToday += 1;
    this.reservedOutputTokens += requestedOutput;
    this.inFlight += 1;
    const controller = new AbortController();
    const abortFromCaller = () => controller.abort(request.signal.reason);
    request.signal.addEventListener("abort", abortFromCaller, { once: true });
    const remaining = Math.max(1, Math.min(this.options.timeoutMs, request.deadlineAt - Date.now()));
    const timeout = setTimeout(() => controller.abort(new Error("Model provider timeout.")), remaining);

    try {
      const response = await this.fetchImpl(this.endpoint, {
        method: "POST",
        headers: {
          "Authorization": "Bearer " + this.options.apiKey,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: this.options.model,
          messages: [{ role: "user", content: request.prompt }],
          max_tokens: requestedOutput,
          temperature: 0.2
        }),
        signal: controller.signal
      });
      if (!response.ok) throw new ModelProviderResponseError();
      const payload: unknown = await response.json();
      if (!payload || typeof payload !== "object") throw new ModelProviderResponseError();
      const root = payload as Record<string, unknown>;
      const choices = root.choices;
      const usage = root.usage;
      if (!Array.isArray(choices) || !choices[0] || typeof choices[0] !== "object" ||
          !usage || typeof usage !== "object") throw new ModelProviderResponseError();
      const message = (choices[0] as Record<string, unknown>).message;
      const completionTokens = (usage as Record<string, unknown>).completion_tokens;
      if (!message || typeof message !== "object" ||
          typeof (message as Record<string, unknown>).content !== "string" ||
          !Number.isInteger(completionTokens) || (completionTokens as number) < 0 ||
          (completionTokens as number) > requestedOutput) throw new ModelProviderResponseError();
      const output = ((message as Record<string, unknown>).content as string).trim();
      if (!output || output.length > 12_000) throw new ModelProviderResponseError();
      this.outputTokensToday += completionTokens as number;
      return output;
    } finally {
      clearTimeout(timeout);
      request.signal.removeEventListener("abort", abortFromCaller);
      this.reservedOutputTokens -= requestedOutput;
      this.inFlight -= 1;
    }
  }

  private rotateDay(): void {
    const currentDay = new Date().toISOString().slice(0, 10);
    if (currentDay !== this.day) {
      this.day = currentDay;
      this.requestsToday = 0;
      this.outputTokensToday = 0;
      this.reservedOutputTokens = 0;
    }
  }
}
