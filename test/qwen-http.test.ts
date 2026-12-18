import { describe, expect, it, vi } from "vitest";
import { QwenHttpProviderClient, QwenHttpProviderError } from "../src/providers/qwen-http.js";

const messages = [{ role: "user" as const, content: "hello" }];
const completion = { model: "Qwen/Qwen3-4B", choices: [{ message: { role: "assistant", content: "hi" } }] };

describe("QwenHttpProviderClient", () => {
  it("sends authenticated bounded requests to the configured HTTPS gateway", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(completion), {
      status: 200, headers: { "content-type": "application/json" },
    }));
    const client = new QwenHttpProviderClient({
      gatewayUrl: "https://gateway.example/v1/chat/completions",
      token: "private-token",
      model: "Qwen/Qwen3-4B",
      fetchImpl,
    });
    await expect(client.chatCompletions(messages, { maxTokens: 64 })).resolves.toEqual(completion);
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe("https://gateway.example/v1/chat/completions");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer private-token");
    expect(JSON.parse(String(init?.body))).toMatchObject({ model: "Qwen/Qwen3-4B", max_tokens: 64 });
  });

  it("rejects non-HTTPS gateway URLs", () => {
    expect(() => new QwenHttpProviderClient({
      gatewayUrl: "http://gateway.example/chat", token: "x", model: "Qwen/Qwen3-4B",
    })).toThrow(/HTTPS/);
  });

  it("rejects malformed or oversized messages before making a request", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const client = new QwenHttpProviderClient({
      gatewayUrl: "https://gateway.example/chat", token: "x", model: "Qwen/Qwen3-4B", fetchImpl,
    });
    await expect(client.chatCompletions([{ role: "user", content: "x".repeat(4_001) }])).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("normalizes upstream HTTP failures", async () => {
    const client = new QwenHttpProviderClient({
      gatewayUrl: "https://gateway.example/chat", token: "x", model: "Qwen/Qwen3-4B",
      fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(new Response("{}", { status: 401 })),
    });
    await expect(client.chatCompletions(messages)).rejects.toMatchObject({
      constructor: QwenHttpProviderError, status: 401,
    });
  });
});
