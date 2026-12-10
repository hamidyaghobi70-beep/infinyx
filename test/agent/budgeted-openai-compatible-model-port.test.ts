import { describe, expect, it, vi } from "vitest";
import {
  BudgetedOpenAICompatibleModelPort,
  ModelBudgetExceededError,
  ModelProviderResponseError
} from "../../src/agent/budgeted-openai-compatible-model-port.js";

const request = () => ({
  prompt: "Create a short product description.",
  signal: new AbortController().signal,
  deadlineAt: Date.now() + 5_000,
  maxOutputTokens: 20
});

function response(content = "Draft text", completionTokens = 8): Response {
  return new Response(JSON.stringify({
    choices: [{ message: { content } }],
    usage: { prompt_tokens: 5, completion_tokens: completionTokens }
  }), { status: 200, headers: { "Content-Type": "application/json" } });
}

function createPort(fetchImpl: typeof fetch, overrides: Record<string, unknown> = {}) {
  return new BudgetedOpenAICompatibleModelPort({
    endpoint: "https://api.example.test/v1/chat/completions",
    apiKey: "test-secret",
    model: "low-cost-model",
    timeoutMs: 2_000,
    maxInputTokens: 100,
    maxOutputTokens: 20,
    maxRequestsPerDay: 3,
    maxTotalTokensPerDay: 120,
    countInputTokens: (serialized: string) => serialized.length,
    allowedHosts: ["api.example.test"],
    fetchImpl,
    ...overrides
  });
}

describe("budgeted optional model adapter", () => {
  it("sends bounded requests to an HTTPS endpoint without following redirects", async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.headers).toMatchObject({ Authorization: "Bearer test-secret" });
      expect(init?.redirect).toBe("error");
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      expect(body.max_tokens).toBe(20);
      expect(body.model).toBe("low-cost-model");
      return response();
    }) as typeof fetch;
    const port = createPort(fetchImpl);
    await expect(port.complete(request())).resolves.toBe("Draft text");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("rejects non-HTTPS endpoints and invalid limits", () => {
    expect(() => createPort(fetch, { endpoint: "http://api.example.test/v1" })).toThrow(TypeError);
    expect(() => createPort(fetch, { maxOutputTokens: 0 })).toThrow(TypeError);
    expect(() => createPort(fetch, { maxInputTokens: 5000 })).toThrow(TypeError);
    expect(() => createPort(fetch, { allowedHosts: ["other.example.test"] })).toThrow(TypeError);
  });

  it("fails closed when request or daily output-token budgets are exhausted", async () => {
    const port = createPort(vi.fn(async () => response("Draft text", 20)) as typeof fetch, {
      maxRequestsPerDay: 1,
      maxTotalTokensPerDay: 120
    });
    await port.complete(request());
    await expect(port.complete(request())).rejects.toBeInstanceOf(ModelBudgetExceededError);
  });

  it("keeps the concurrency ceiling global across a UTC day rollover", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-08T23:59:59.000Z"));
      let resolveFirst!: (value: Response) => void;
      let resolveSecond!: (value: Response) => void;
      const fetchImpl = vi.fn()
        .mockImplementationOnce(() => new Promise<Response>((resolve) => { resolveFirst = resolve; }))
        .mockImplementationOnce(() => new Promise<Response>((resolve) => { resolveSecond = resolve; })) as typeof fetch;
      const port = createPort(fetchImpl, { maxTotalTokensPerDay: 500 });
      const first = port.complete(request());
      const second = port.complete(request());
      vi.setSystemTime(new Date("2026-12-09T00:00:01.000Z"));
      await expect(port.complete(request())).rejects.toBeInstanceOf(ModelBudgetExceededError);
      resolveFirst(response());
      resolveSecond(response());
      await Promise.all([first, second]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects incomplete provider responses instead of accepting unmetered output", async () => {
    const port = createPort(vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: "unmetered" } }],
      usage: { completion_tokens: 8 }
    }), { status: 200 })) as typeof fetch);
    await expect(port.complete(request())).rejects.toBeInstanceOf(ModelProviderResponseError);
  });

  it("rejects zero-token usage for a non-empty prompt and response", async () => {
    const port = createPort(vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: "non-empty output" } }],
      usage: { prompt_tokens: 0, completion_tokens: 0 }
    }), { status: 200 })) as typeof fetch);
    await expect(port.complete(request())).rejects.toBeInstanceOf(ModelProviderResponseError);
  });

  it("rejects a non-finite request deadline before dispatch", async () => {
    const fetchImpl = vi.fn() as typeof fetch;
    const port = createPort(fetchImpl);
    await expect(port.complete({ ...request(), deadlineAt: Number.NaN })).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects a prompt above the byte-size ceiling before tokenization", async () => {
    const countInputTokens = vi.fn(() => 1);
    const fetchImpl = vi.fn() as typeof fetch;
    const port = createPort(fetchImpl, { maxPromptBytes: 4, countInputTokens });
    await expect(port.complete({ ...request(), prompt: "longer" })).rejects.toThrow(TypeError);
    expect(countInputTokens).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects a prompt when the injected model tokenizer exceeds the input ceiling", async () => {
    const fetchImpl = vi.fn() as typeof fetch;
    const port = createPort(fetchImpl, {
      maxInputTokens: 5,
      countInputTokens: () => 6
    });
    await expect(port.complete({ ...request(), prompt: "سلام" })).rejects.toThrow(TypeError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects a declared oversized response before reading its body", async () => {
    const fetchImpl = vi.fn(async () => new Response("small", {
      status: 200,
      headers: { "Content-Length": "2048" }
    })) as typeof fetch;
    const port = createPort(fetchImpl, { maxResponseBytes: 1024 });
    await expect(port.complete(request())).rejects.toBeInstanceOf(ModelProviderResponseError);
  });

  it("rejects oversized response bodies before parsing", async () => {
    const large = new Response("x".repeat(2048), { status: 200 });
    const fetchImpl = vi.fn(async () => large) as typeof fetch;
    const port = createPort(fetchImpl, { maxResponseBytes: 1024 });
    await expect(port.complete(request())).rejects.toBeInstanceOf(ModelProviderResponseError);
  });

  it("rejects invalid per-request output token limits before dispatch", async () => {
    const fetchImpl = vi.fn() as typeof fetch;
    const port = createPort(fetchImpl);
    await expect(port.complete({ ...request(), maxOutputTokens: -1 })).rejects.toThrow(TypeError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("does not send a request after the caller deadline has expired", async () => {
    const fetchImpl = vi.fn() as typeof fetch;
    const port = createPort(fetchImpl);
    await expect(port.complete({ ...request(), deadlineAt: Date.now() - 1 })).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
