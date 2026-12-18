import { afterEach, describe, expect, it, vi } from "vitest";
import { QwenColabClient } from "../src/providers/qwen-colab.js";

const baseConfig = {
  baseUrl: "https://qwen-bridge.example.test",
  token: "test-colab-token",
  model: "Qwen/Qwen3-4B",
  timeoutMs: 5_000,
};

afterEach(() => vi.restoreAllMocks());

describe("QwenColabClient", () => {
  it("requires HTTPS and the exact supported model ID", () => {
    expect(() => new QwenColabClient({ ...baseConfig, baseUrl: "http://localhost:8000" }))
      .toThrow(/HTTPS/);
    expect(() => new QwenColabClient({ ...baseConfig, model: "another-model" }))
      .toThrow(/Qwen\/Qwen3-4B/);
  });

  it("sends authenticated OpenAI-compatible chat completions", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({
        id: "colab-qwen3-4b",
        model: "Qwen/Qwen3-4B",
        choices: [{ index: 0, message: { role: "assistant", content: "سلام" }, finish_reason: "stop" }],
      }), { status: 200, headers: { "content-type": "application/json" } }),
    );
    const client = new QwenColabClient({ ...baseConfig, fetchImpl });

    const result = await client.chatCompletions([{ role: "user", content: "سلام" }], {
      maxTokens: 128,
    });

    expect(result.choices[0]?.message.content).toBe("سلام");
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(String(url)).toBe("https://qwen-bridge.example.test/v1/chat/completions");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test-colab-token");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      model: "Qwen/Qwen3-4B",
      stream: false,
      max_tokens: 128,
    });
  });

  it("rejects oversized messages before making a request", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const client = new QwenColabClient({ ...baseConfig, fetchImpl });
    await expect(client.chatCompletions([{ role: "user", content: "x".repeat(4_001) }]))
      .rejects.toThrow(/Invalid chat message/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
