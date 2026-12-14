import { describe, expect, it, vi } from "vitest";
import { OpenAiCompatibleCompanionProvider } from "../../src/core/rinovyx-companion/openai-compatible-provider.js";

const request = {
  modelTier: "efficient" as const,
  systemInstruction: "Character rules",
  messages: [{ role: "user" as const, content: "سلام" }],
  maxOutputTokens: 128
};

function provider(fetchImpl: typeof fetch, overrides: Partial<ConstructorParameters<typeof OpenAiCompatibleCompanionProvider>[0]> = {}) {
  return new OpenAiCompatibleCompanionProvider({
    endpoint: "http://127.0.0.1:11434",
    modelByTier: { efficient: "local-small", advanced: "local-large" },
    fetchImpl,
    ...overrides
  });
}

describe("OpenAI-compatible companion provider adapter", () => {
  it("does not make a request until generate is explicitly called", () => {
    const fetchImpl = vi.fn<typeof fetch>();
    provider(fetchImpl);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("sends the selected tier, character instruction, and messages to the configured endpoint", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({
      model: "local-small-v1",
      choices: [{ message: { content: "سلام، خوش اومدی." } }],
      usage: { prompt_tokens: 21, completion_tokens: 9 }
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    const result = await provider(fetchImpl).generate(request);

    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("http://127.0.0.1:11434/v1/chat/completions");
    expect(JSON.parse(String(init?.body))).toEqual({
      model: "local-small",
      messages: [
        { role: "system", content: "Character rules" },
        { role: "user", content: "سلام" }
      ],
      max_tokens: 128,
      temperature: 0.7
    });
    expect(result).toEqual({
      text: "سلام، خوش اومدی.",
      inputTokens: 21,
      outputTokens: 9,
      providerModel: "local-small-v1"
    });
  });

  it("uses the advanced model for advanced requests and sends an optional key only as a header", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({
      choices: [{ message: { content: "تحلیل انجام شد." } }]
    }), { status: 200 }));
    await provider(fetchImpl, { apiKey: "test-secret" }).generate({ ...request, modelTier: "advanced" });

    const [, init] = fetchImpl.mock.calls[0]!;
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test-secret");
    expect(JSON.parse(String(init?.body)).model).toBe("local-large");
    expect(String(init?.body)).not.toContain("test-secret");
  });

  it("requires HTTPS for every non-loopback inference endpoint", () => {
    const fetchImpl = vi.fn<typeof fetch>();
    expect(() => provider(fetchImpl, {
      endpoint: "http://inference.internal:11434"
    })).toThrow(/require HTTPS/u);
    expect(() => provider(fetchImpl, {
      endpoint: "http://inference.internal:11434",
      apiKey: "test-secret"
    })).toThrow(/require HTTPS/u);
    expect(() => provider(fetchImpl, {
      endpoint: "https://inference.example",
      apiKey: "test-secret"
    })).not.toThrow();
    expect(() => provider(fetchImpl, {
      endpoint: "http://127.0.0.1:11434",
      apiKey: "test-secret"
    })).not.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects unsafe endpoint protocols and invalid timeout configuration", () => {
    const fetchImpl = vi.fn<typeof fetch>();
    expect(() => provider(fetchImpl, { endpoint: "file:///tmp/model" })).toThrow(/HTTP or HTTPS/u);
    expect(() => provider(fetchImpl, { endpoint: "http://user:pass@127.0.0.1:11434" })).toThrow(/credentials/u);
    expect(() => provider(fetchImpl, { endpoint: "http://127.0.0.1:11434?token=secret" })).toThrow(/credentials/u);
    expect(() => provider(fetchImpl, { timeoutMs: 1 })).toThrow(/timeout/u);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects an invalid runtime model tier before making a network request", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(provider(fetchImpl).generate({ ...request, modelTier: "unknown" as "efficient" })).rejects.toThrow(/tier is invalid/u);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects excessive output budgets before making a network request", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(provider(fetchImpl).generate({ ...request, maxOutputTokens: 100_000 })).rejects.toThrow(/token limit/u);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects oversized conversation context before making a network request", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(provider(fetchImpl).generate({
      ...request,
      messages: [{ role: "user", content: "x".repeat(8_001) }]
    })).rejects.toThrow(/per-message size limit/u);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects too many conversation messages before making a network request", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const messages = Array.from({ length: 25 }, () => ({ role: "user" as const, content: "سلام" }));
    await expect(provider(fetchImpl).generate({ ...request, messages })).rejects.toThrow(/between 1 and 24/u);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("does not expose provider response bodies on HTTP errors", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response("private-provider-detail", { status: 503 }));
    await expect(provider(fetchImpl).generate(request)).rejects.toThrow("status 503");
    await expect(provider(fetchImpl).generate(request)).rejects.not.toThrow("private-provider-detail");
  });

  it("aborts an inference request when the configured deadline expires", async () => {
    const fetchImpl = vi.fn<typeof fetch>((_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    }));
    await expect(provider(fetchImpl, { timeoutMs: 100 }).generate(request)).rejects.toThrow();
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(fetchImpl.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  it("rejects oversized model responses before parsing them", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response("x".repeat(1_048_577), { status: 200 }));
    await expect(provider(fetchImpl).generate(request)).rejects.toThrow(/size limit/u);
  });

  it("rejects empty model responses", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({
      choices: [{ message: { content: "   " } }]
    }), { status: 200 }));
    await expect(provider(fetchImpl).generate(request)).rejects.toThrow(/empty response/u);
  });
});
