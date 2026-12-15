import { describe, expect, it, vi } from "vitest";
import {
  createOpenAiCompatibleCompanionProviderFromEnvironment,
  OpenAiCompatibleCompanionProvider
} from "../../../src/core/rinovyx-companion/openai-compatible-provider.js";

const request = {
  modelTier: "efficient" as const,
  systemInstruction: "You are a test assistant.",
  messages: [{ role: "user" as const, content: "سلام" }],
  maxOutputTokens: 120
};

describe("OpenAI-compatible companion provider", () => {
  it("sends the API key only in the server-side authorization header", async () => {
    const fetchImplementation = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer server-secret");
      return new Response(JSON.stringify({
        model: "test-model",
        choices: [{ message: { content: "سلام، چطور می‌توانم کمک کنم؟" } }],
        usage: { prompt_tokens: 11, completion_tokens: 9 }
      }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const provider = new OpenAiCompatibleCompanionProvider({
      providerId: "test-provider",
      baseUrl: "https://api.example.test/v1",
      apiKey: "server-secret",
      efficientModel: "test-model",
      fetchImplementation
    });
    const result = await provider.generate(request);
    expect(fetchImplementation).toHaveBeenCalledOnce();
    expect(String(fetchImplementation.mock.calls[0][0])).toBe("https://api.example.test/v1/chat/completions");
    expect(result).toEqual({
      text: "سلام، چطور می‌توانم کمک کنم؟",
      inputTokens: 11,
      outputTokens: 9,
      providerModel: "test-model"
    });
  });

  it("selects the advanced model only for advanced turns", async () => {
    const fetchImplementation = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      expect(body.model).toBe("advanced-model");
      return new Response(JSON.stringify({
        model: "advanced-model",
        choices: [{ message: { content: "پاسخ" } }],
        usage: { prompt_tokens: 2, completion_tokens: 3 }
      }), { status: 200 });
    });
    const provider = new OpenAiCompatibleCompanionProvider({
      providerId: "test-provider",
      baseUrl: "https://api.example.test/v1",
      apiKey: "server-secret",
      efficientModel: "fast-model",
      advancedModel: "advanced-model",
      fetchImplementation
    });
    await provider.generate({ ...request, modelTier: "advanced" });
    expect(fetchImplementation).toHaveBeenCalledOnce();
  });

  it("rejects insecure remote endpoints and malformed provider configuration", () => {
    expect(() => new OpenAiCompatibleCompanionProvider({
      providerId: "test-provider",
      baseUrl: "http://api.example.test/v1",
      apiKey: "secret",
      efficientModel: "model"
    })).toThrow("HTTPS");
    expect(() => new OpenAiCompatibleCompanionProvider({
      providerId: "test-provider",
      baseUrl: "https://user:pass@api.example.test/v1",
      apiKey: "secret",
      efficientModel: "model"
    })).toThrow("credentials");
  });

  it("does not create a provider until all server environment values exist", () => {
    expect(createOpenAiCompatibleCompanionProviderFromEnvironment({})).toBeNull();
    expect(() => createOpenAiCompatibleCompanionProviderFromEnvironment({
      RINOVYX_LLM_PROVIDER_ID: "test-provider",
      RINOVYX_LLM_API_KEY: "secret"
    } as NodeJS.ProcessEnv)).toThrow("incomplete");
  });

  it("does not expose provider error response bodies to callers", async () => {
    const provider = new OpenAiCompatibleCompanionProvider({
      baseUrl: "https://api.example.test/v1",
      apiKey: "server-secret",
      efficientModel: "test-model",
      providerId: "test-provider",
      fetchImplementation: vi.fn(async () => new Response("sensitive provider diagnostic", { status: 500 }))
    });
    await expect(provider.generate(request)).rejects.toThrow("Model provider request failed.");
  });
});
