import { describe, expect, it } from "vitest";
import {
  createConfiguredMarketingModelPort,
  OpenAiCompatibleModelPort
} from "../../src/agent/openai-compatible-model-port.js";

describe("OpenAI-compatible marketing model transport", () => {
  it("stays disabled unless explicit server-side opt-in is enabled", () => {
    expect(createConfiguredMarketingModelPort({})).toBeUndefined();
    expect(createConfiguredMarketingModelPort({
      RINOVYX_MARKETING_MODEL_URL: "https://provider.example/v1/chat/completions",
      RINOVYX_MARKETING_MODEL_NAME: "model-a",
      RINOVYX_MARKETING_MODEL_API_KEY: "secret"
    })).toBeUndefined();
  });

  it("requires complete configuration after explicit opt-in", () => {
    expect(() => createConfiguredMarketingModelPort({
      RINOVYX_MARKETING_MODEL_ENABLED: "true"
    })).toThrow("RINOVYX marketing model configuration is incomplete.");
  });

  it("constructs only with a valid HTTPS endpoint and credentials", () => {
    expect(createConfiguredMarketingModelPort({
      RINOVYX_MARKETING_MODEL_ENABLED: "true",
      RINOVYX_MARKETING_MODEL_URL: "https://provider.example/v1/chat/completions",
      RINOVYX_MARKETING_MODEL_NAME: "model-a",
      RINOVYX_MARKETING_MODEL_API_KEY: "secret"
    })).toBeInstanceOf(OpenAiCompatibleModelPort);
    expect(() => new OpenAiCompatibleModelPort({
      endpoint: "http://provider.example/v1/chat/completions",
      model: "model-a",
      apiKey: "secret"
    })).toThrow("The model endpoint must be a valid HTTPS URL.");
  });

  it("sends a bounded JSON-mode request and extracts only the model content", async () => {
    let captured: RequestInit | undefined;
    const model = new OpenAiCompatibleModelPort({
      endpoint: "https://provider.example/v1/chat/completions",
      model: "model-a",
      apiKey: "secret",
      fetchImplementation: async (_input, init) => {
        captured = init;
        return new Response(JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ bodies: ["one", "two", "three"] }) } }]
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
    });
    const output = await model.complete({
      systemPrompt: "Trusted policy.",
      prompt: JSON.stringify({ productName: "item" }),
      signal: new AbortController().signal,
      deadlineAt: Date.now() + 5_000,
      maxOutputTokens: 900
    });
    const body = JSON.parse(String(captured?.body)) as Record<string, unknown>;
    expect(output).toBe(JSON.stringify({ bodies: ["one", "two", "three"] }));
    expect(body.messages).toEqual([
      { role: "system", content: "Trusted policy." },
      { role: "user", content: JSON.stringify({ productName: "item" }) }
    ]);
    expect(body.max_tokens).toBe(900);
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(new Headers(captured?.headers).get("authorization")).toBe("Bearer secret");
    expect(captured?.redirect).toBe("error");
  });

  it("rejects an oversized declared content length before reading the response body", async () => {
    const model = new OpenAiCompatibleModelPort({
      endpoint: "https://provider.example/v1/chat/completions",
      model: "model-a",
      apiKey: "secret",
      fetchImplementation: async () => new Response(null, {
        status: 200,
        headers: {
          "content-type": "application/json",
          "content-length": "64001"
        }
      })
    });
    await expect(model.complete({
      prompt: "{}",
      signal: new AbortController().signal,
      deadlineAt: Date.now() + 5_000
    })).rejects.toThrow("Model provider response exceeded the configured limit.");
  });

  it("rejects oversized streamed responses before buffering the full body", async () => {
    const oversized = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(32_001));
        controller.enqueue(new Uint8Array(32_001));
        controller.close();
      }
    });
    const model = new OpenAiCompatibleModelPort({
      endpoint: "https://provider.example/v1/chat/completions",
      model: "model-a",
      apiKey: "secret",
      fetchImplementation: async () => new Response(oversized, {
        status: 200,
        headers: { "content-type": "application/json" }
      })
    });
    await expect(model.complete({
      prompt: "{}",
      signal: new AbortController().signal,
      deadlineAt: Date.now() + 5_000
    })).rejects.toThrow("Model provider response exceeded the configured limit.");
  });

  it("rejects non-JSON provider responses", async () => {
    const model = new OpenAiCompatibleModelPort({
      endpoint: "https://provider.example/v1/chat/completions",
      model: "model-a",
      apiKey: "secret",
      fetchImplementation: async () => new Response("<html>error</html>", {
        status: 200,
        headers: { "content-type": "text/html" }
      })
    });
    await expect(model.complete({
      prompt: "{}",
      signal: new AbortController().signal,
      deadlineAt: Date.now() + 5_000
    })).rejects.toThrow("Model provider returned an unsupported content type.");
  });

  it("rejects API credentials embedded in endpoint query parameters", () => {
    expect(() => new OpenAiCompatibleModelPort({
      endpoint: "https://provider.example/v1/chat/completions?api_key=secret",
      model: "model-a",
      apiKey: "secret"
    })).toThrow("The model provider configuration is invalid.");
  });

  it("does not accept credentials embedded in an endpoint URL", () => {
    expect(() => new OpenAiCompatibleModelPort({
      endpoint: "https://user:pass@provider.example/v1/chat/completions",
      model: "model-a",
      apiKey: "secret"
    })).toThrow("The model provider configuration is invalid.");
  });
});
