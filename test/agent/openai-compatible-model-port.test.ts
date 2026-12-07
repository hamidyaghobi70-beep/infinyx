import { describe, expect, it, vi } from "vitest";
import {
  ModelProviderRequestError,
  OpenAiCompatibleModelPort
} from "../../src/agent/openai-compatible-model-port.js";

function makeRequest() {
  return {
    prompt: "Return a JSON object.",
    signal: new AbortController().signal,
    deadlineAt: Date.now() + 5_000
  };
}

describe("OpenAI-compatible model adapter", () => {
  it("sends a bounded completion request and returns message content", async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.method).toBe("POST");
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test-secret");
      const body = JSON.parse(String(init?.body)) as { model: string };
      expect(body.model).toBe("test-model");
      return new Response(JSON.stringify({
        choices: [{ message: { content: ' { "ok": true } ' } }]
      }), { status: 200 });
    });
    const model = new OpenAiCompatibleModelPort({
      endpoint: "https://model.example.test/v1/chat/completions",
      apiKey: "test-secret",
      model: "test-model",
      fetchImpl
    });

    await expect(model.complete(makeRequest())).resolves.toBe('{ "ok": true }');
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("rejects insecure endpoints and malformed provider responses", async () => {
    expect(() => new OpenAiCompatibleModelPort({
      endpoint: "http://model.example.test/v1/chat/completions",
      apiKey: "secret",
      model: "test"
    })).toThrow(TypeError);

    const model = new OpenAiCompatibleModelPort({
      endpoint: "https://model.example.test/v1/chat/completions",
      apiKey: "secret",
      model: "test",
      fetchImpl: async () => new Response("unavailable", { status: 503 })
    });
    await expect(model.complete(makeRequest())).rejects.toBeInstanceOf(ModelProviderRequestError);
  });

  it("does not call the provider after cancellation", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = vi.fn();
    const model = new OpenAiCompatibleModelPort({
      endpoint: "https://model.example.test/v1/chat/completions",
      apiKey: "secret",
      model: "test",
      fetchImpl
    });
    await expect(model.complete({
      ...makeRequest(),
      signal: controller.signal
    })).rejects.toBeInstanceOf(ModelProviderRequestError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
