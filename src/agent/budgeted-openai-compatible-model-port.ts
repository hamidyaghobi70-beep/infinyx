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
  private budget = { day: "", requests: 0, consumedTokens: 0, reservedTokens: 0, inFlight: 0 };

  constructor(private readonly options: OpenAICompatibleModelPortOptions) {
    this.endpoint = new URL(options.endpoint);
    if (this.endpoint.protocol !== "https:" ||
        this.endpoint.username || this.endpoint.password ||
        this.endpoint.hash || this.endpoint.search ||
        !options.apiKey.trim() || !options.model.trim() ||
        !Number.isInteger(options.timeoutMs) || options.timeoutMs < 500 || options.timeoutMs > 30_000 ||
        !Number.isInteger(options.maxInputTokens) || options.maxInputTokens < 1 || options.maxInputTokens > 4096 ||
        !Number.isInteger(options.maxOutputTokens) || options.maxOutputTokens < 1 || options.maxOutputTokens > 2048 ||
        !Number.isInteger(options.maxRequestsPerDay) || options.maxRequestsPerDay < 1 ||
        !Number.isInteger(options.maxTotalTokensPerDay) || options.maxTotalTokensPerDay < options.maxInputTokens + options.maxOutputTokens) {
      throw new TypeError("Invalid model provider configuration.");
    }
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async complete(request: ModelCompletionRequest): Promise<string> {
    // UTF-8 byte length is a conservative pre-dispatch upper bound on token
    // count: every token must consume at least one input byte. This may reject
    // some prompts that a provider tokenizer would fit, but it prevents a
    // character-count check from under-reserving the configured token ceiling.
    const promptBytes = new TextEncoder().encode(request.prompt).byteLength;
    if (promptBytes === 0 || promptBytes > this.options.maxInputTokens) {
      throw new TypeError("Model prompt exceeds the configured input-token safety boundary.");
    }
    if (request.signal.aborted || Date.now() >= request.deadlineAt) {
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
    if (budget.inFlight >= 2 ||
        budget.requests >= this.options.maxRequestsPerDay ||
        budget.consumedTokens + budget.reservedTokens + this.options.maxInputTokens + requestedOutput > this.options.maxTotalTokensPerDay) {
      throw new ModelBudgetExceededError();
    }

    budget.requests += 1;
    budget.reservedTokens += this.options.maxInputTokens + requestedOutput;
    budget.inFlight += 1;
    const controller = new AbortController();
    const abortFromCaller = () => controller.abort(request.signal.reason);
    request.signal.addEventListener("abort", abortFromCaller, { once: true });
    const remaining = Math.max(1, Math.min(this.options.timeoutMs, request.deadlineAt - Date.now()));
    const timeout = setTimeout(() => controller.abort(new Error("Model provider timeout.")), remaining);
    let dispatchAttempted = false;
    let usageSettled = false;

    try {
      // Once fetch is invoked, a thrown error or timeout cannot prove that the
      // provider did not receive the request. Conservatively consume the full
      // reservation unless validated usage settles the request.
      dispatchAttempted = true;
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
      if (controller.signal.aborted || Date.now() >= request.deadlineAt) {
        throw new DOMException("Model request deadline exceeded.", "AbortError");
      }
      if (!response.ok) throw new ModelProviderResponseError();
      const payload: unknown = await response.json();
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
          !Number.isInteger(promptTokens) || (promptTokens as number) < 0 ||
          (promptTokens as number) > this.options.maxInputTokens ||
          !Number.isInteger(completionTokens) || (completionTokens as number) < 0 ||
          (completionTokens as number) > requestedOutput ||
          (promptTokens as number) + (completionTokens as number) > this.options.maxTotalTokensPerDay) throw new ModelProviderResponseError();
      const output = ((message as Record<string, unknown>).content as string).trim();
      if (!output || output.length > 12_000) throw new ModelProviderResponseError();
      budget.consumedTokens += (promptTokens as number) + (completionTokens as number);
      usageSettled = true;
      return output;
    } finally {
      clearTimeout(timeout);
      request.signal.removeEventListener("abort", abortFromCaller);
      if (dispatchAttempted && !usageSettled) {
        budget.consumedTokens += this.options.maxInputTokens + requestedOutput;
      }
      budget.reservedTokens -= this.options.maxInputTokens + requestedOutput;
      budget.inFlight -= 1;
    }
  }

  private currentBudget(): typeof this.budget {
    const currentDay = new Date().toISOString().slice(0, 10);
    if (currentDay !== this.budget.day) {
      this.budget = {
        day: currentDay,
        requests: 0,
        consumedTokens: 0,
        reservedTokens: 0,
        inFlight: 0
      };
    }
    return this.budget;
  }
}
