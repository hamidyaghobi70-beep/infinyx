import { afterEach, describe, expect, it, vi } from "vitest";
import {
  NeonAiGatewayClient,
  NeonAiGatewayError,
  type NeonGatewayConfig,
} from "../src/providers/neon-ai-gateway.js";

const baseConfig = {
  baseUrl: "https://branch-test-api.ai.example.neon.tech",
  token: "test-token",
  model: "qwen3-4b",
  timeoutMs: 5_000,
} satisfies Omit<NeonGatewayConfig, "fetchImpl">;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("NeonAiGatewayClient", () => {
  it("rejects non-HTTPS gateway URLs", () => {
    expect(
      () => new NeonAiGatewayClient({ ...baseConfig, baseUrl: "http://localhost:3000" }),
    ).toThrow(/HTTPS/);
  });

  it("requires the selected model to be enabled in the branch catalog", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ data: [{ id: "qwen3-4b", enabled: false }] }), {
        status: 200,
      }),
    );
    const client = new NeonAiGatewayClient({ ...baseConfig, fetchImpl });

    await expect(client.assertModelEnabled()).rejects.toBeInstanceOf(NeonAiGatewayError);
    expect(fetchImpl).toHaveBeenCalledWith(
      new URL("https://branch-test-api.ai.example.neon.tech/v1/models"),
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("sends a non-streaming chat request with the branch token", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: "chat-test",
          choices: [{ message: { role: "assistant", content: "سلام" } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const client = new NeonAiGatewayClient({ ...baseConfig, fetchImpl });

    const result = await client.chatCompletions(
      [{ role: "user", content: "سلام" }],
      { maxTokens: 64 },
    );

    expect(result.choices[0]?.message.content).toBe("سلام");
    const [, init] = fetchImpl.mock.calls[0] ?? [];
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test-token");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      model: "qwen3-4b",
      stream: false,
      max_tokens: 64,
    });
  });

  it("rejects invalid messages before making a network request", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const client = new NeonAiGatewayClient({ ...baseConfig, fetchImpl });

    await expect(
      client.chatCompletions([{ role: "user", content: "" }]),
    ).rejects.toThrow(/Invalid chat message/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
