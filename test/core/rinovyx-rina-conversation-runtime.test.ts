import { describe, expect, it, vi } from "vitest";
import {
  createRinovyxOpenAiCompatibleRinaProvider,
  createRinovyxRinaConversationRuntime,
  type RinovyxRinaChatMessage
} from "../../src/core/rinovyx-rina-conversation-runtime.js";
import { createRinovyxRinaToolRegistry } from "../../src/core/rinovyx-rina-tool-registry.js";

const tenantId = "tenant-a";
const subjectId = "seller-a";
const conversationId = "00000000-0000-4000-8000-000000000123";
const principal = { tenantId, subjectId, permissions: ["marketing.read"] };

function fixture() {
  const stored: { revision: number; messages: readonly RinovyxRinaChatMessage[] } = {
    revision: 0,
    messages: []
  };
  const conversations = {
    load: vi.fn(async () => stored),
    save: vi.fn(async (input: {
      expectedRevision: number;
      messages: readonly RinovyxRinaChatMessage[];
    }) => {
      if (input.expectedRevision !== stored.revision) return false;
      Object.assign(stored, { revision: stored.revision + 1, messages: input.messages });
      return true;
    })
  };
  const usage = {
    reserve: vi.fn(async () => ({
      markDispatched: vi.fn(async () => true),
      settle: vi.fn(async () => true),
      markUnknownOutcome: vi.fn(async () => undefined),
      releaseBeforeDispatch: vi.fn(async () => undefined)
    }))
  };
  const catalog = {
    getStoreProfile: vi.fn(async () => ({ storeName: "فروشگاه آزمایشی", businessDescription: "کسب‌وکار خانگی" })),
    search: vi.fn(async () => ({ products: [{ productId: "p-1", name: "کیف چرمی" }] })),
    getProduct: vi.fn(async () => ({ productId: "p-1", name: "کیف چرمی", material: "چرم طبیعی" }))
  };
  return { stored, conversations, usage, catalog };
}

describe("Rina tenant-scoped conversation runtime", () => {
  it("keeps multi-turn context and invokes only the tenant-bound catalog tools", async () => {
    const f = fixture();
    const provider = {
      complete: vi.fn()
        .mockResolvedValueOnce({
          message: {
            role: "assistant",
            content: null,
            tool_calls: [{
              id: "call-1",
              type: "function",
              function: { name: "catalog_search", arguments: JSON.stringify({ query: "کیف" }) }
            }]
          },
          inputTokens: 100,
          outputTokens: 20,
          requestId: "req-1"
        })
        .mockResolvedValueOnce({
          message: { role: "assistant", content: "در کاتالوگ فروشگاهت یک کیف چرمی ثبت شده است." },
          inputTokens: 150,
          outputTokens: 30,
          requestId: "req-2"
        })
    };
    const runtime = createRinovyxRinaConversationRuntime({
      provider,
      conversations: f.conversations,
      usage: f.usage,
      tools: createRinovyxRinaToolRegistry(f.catalog),
      authorize: async () => true
    });
    const result = await runtime.turn(principal, {
      tenantId, subjectId, conversationId, message: "محصولات کیفم را بررسی کن."
    });
    expect(result).toMatchObject({ status: "completed", toolCalls: 1, revision: 1 });
    expect(f.catalog.search).toHaveBeenCalledWith({ query: "کیف", limit: 20 });
    expect(provider.complete).toHaveBeenCalledTimes(2);
    expect(provider.complete.mock.calls[1]?.[0].messages.some(item => item.role === "tool")).toBe(true);
    expect(f.stored.messages).toHaveLength(2);

    const secondProvider = {
      complete: vi.fn(async (input: { messages: readonly RinovyxRinaChatMessage[] }) => ({
        message: { role: "assistant" as const, content: input.messages.some(item => item.content?.includes("کیف چرمی"))
          ? "بله، همان کیف چرمی را می‌توانیم دقیق‌تر بررسی کنیم."
          : "برای پاسخ دقیق‌تر، محصول را مشخص کن." },
        inputTokens: 100,
        outputTokens: 25,
        requestId: "req-3"
      }))
    };
    const nextRuntime = createRinovyxRinaConversationRuntime({
      provider: secondProvider,
      conversations: f.conversations,
      usage: f.usage,
      tools: createRinovyxRinaToolRegistry(f.catalog),
      authorize: async () => true
    });
    const next = await nextRuntime.turn(principal, {
      tenantId, subjectId, conversationId, message: "همان محصول را می‌گویم."
    });
    expect(next.status).toBe("completed");
    expect(secondProvider.complete.mock.calls[0]?.[0].messages.some(item =>
      item.role === "assistant" && item.content?.includes("کیف چرمی")
    )).toBe(true);
  });

  it("uses the server-selected seller assistant persona without changing the shared provider runtime", async () => {
    const f = fixture();
    const provider = {
      complete: vi.fn(async (input: { messages: readonly RinovyxRinaChatMessage[] }) => {
        expect(input.messages[0]?.role).toBe("system");
        expect(String(input.messages[0]?.content)).toContain("دستیار هوشمند فروشنده");
        expect(String(input.messages[0]?.content)).not.toContain("عامل هوشمند بازاریابی");
        return {
          message: { role: "assistant" as const, content: "برای افزودن محصول، وارد بخش محصولات شو." },
          inputTokens: 25,
          outputTokens: 12,
          requestId: "seller-assistant"
        };
      })
    };
    const runtime = createRinovyxRinaConversationRuntime({
      provider,
      conversations: f.conversations,
      usage: f.usage,
      tools: createRinovyxRinaToolRegistry(f.catalog, { mode: "seller" }),
      systemPrompt: [
        "تو دستیار هوشمند فروشنده در RINOVYX هستی.",
        "فقط راهنمایی و خواندن اطلاعات مجاز است."
      ].join("\\n"),
      authorize: async () => true
    });
    const result = await runtime.turn(principal, {
      tenantId, subjectId, conversationId, message: "چطور محصول اضافه کنم؟"
    });
    expect(result.status).toBe("completed");
    expect(provider.complete).toHaveBeenCalledTimes(1);
  });

  it("bounds oversized stored context before reserving or dispatching inference", async () => {
    const f = fixture();
    f.stored.messages = Array.from({ length: 12 }, (_, index) => ({
      role: index % 2 === 0 ? "user" as const : "assistant" as const,
      content: "متن سابقه ".repeat(1_000)
    }));
    const provider = {
      complete: vi.fn(async (input: { messages: readonly RinovyxRinaChatMessage[] }) => {
        expect(Buffer.byteLength(JSON.stringify(input.messages), "utf8")).toBeLessThanOrEqual(120 * 1024);
        return {
          message: { role: "assistant" as const, content: "پاسخ کوتاه." },
          inputTokens: 10,
          outputTokens: 5,
          requestId: "bounded-context"
        };
      })
    };
    const runtime = createRinovyxRinaConversationRuntime({
      provider,
      conversations: f.conversations,
      usage: f.usage,
      tools: createRinovyxRinaToolRegistry(f.catalog),
      authorize: async () => true
    });
    const result = await runtime.turn(principal, {
      tenantId, subjectId, conversationId, message: "سلام"
    });
    expect(result.status).toBe("completed");
    expect(f.usage.reserve).toHaveBeenCalledTimes(1);
    expect(provider.complete).toHaveBeenCalledTimes(1);
  });

  it("rejects cross-tenant and unauthorized conversation access before model dispatch", async () => {
    const f = fixture();
    const provider = { complete: vi.fn() };
    const runtime = createRinovyxRinaConversationRuntime({
      provider,
      conversations: f.conversations,
      usage: f.usage,
      tools: createRinovyxRinaToolRegistry(f.catalog),
      authorize: async () => false
    });
    const wrongTenant = await runtime.turn(principal, {
      tenantId: "tenant-b", subjectId, conversationId, message: "سلام"
    });
    expect(wrongTenant).toMatchObject({ status: "rejected", code: "INVALID_SCOPE" });
    const forbidden = await runtime.turn(principal, {
      tenantId, subjectId, conversationId, message: "سلام"
    });
    expect(forbidden).toMatchObject({ status: "rejected", code: "FORBIDDEN" });
    expect(provider.complete).not.toHaveBeenCalled();
    expect(f.usage.reserve).not.toHaveBeenCalled();
  });

  it("never retries automatically after an uncertain provider outcome", async () => {
    const f = fixture();
    const markUnknownOutcome = vi.fn(async () => undefined);
    f.usage.reserve.mockResolvedValue({
      markDispatched: vi.fn(async () => true),
      settle: vi.fn(async () => true),
      markUnknownOutcome,
      releaseBeforeDispatch: vi.fn(async () => undefined)
    });
    const provider = { complete: vi.fn(async () => { throw new Error("provider timeout"); }) };
    const runtime = createRinovyxRinaConversationRuntime({
      provider,
      conversations: f.conversations,
      usage: f.usage,
      tools: createRinovyxRinaToolRegistry(f.catalog),
      authorize: async () => true
    });
    const result = await runtime.turn(principal, {
      tenantId, subjectId, conversationId, message: "سلام"
    });
    expect(result.status).toBe("pending_reconciliation");
    expect(provider.complete).toHaveBeenCalledTimes(1);
    expect(markUnknownOutcome).toHaveBeenCalledTimes(1);
    expect(f.conversations.save).not.toHaveBeenCalled();
  });

  it("rejects duplicate provider tool-call identifiers before executing catalog tools", async () => {
    const f = fixture();
    const provider = {
      complete: vi.fn(async () => ({
        message: {
          role: "assistant" as const,
          content: null,
          tool_calls: [
            { id: "duplicate-call", type: "function" as const,
              function: { name: "catalog_search", arguments: JSON.stringify({ query: "کیف" }) } },
            { id: "duplicate-call", type: "function" as const,
              function: { name: "catalog_search", arguments: JSON.stringify({ query: "کفش" }) } }
          ]
        },
        inputTokens: 20,
        outputTokens: 10,
        requestId: "duplicate-tool-call"
      }))
    };
    const runtime = createRinovyxRinaConversationRuntime({
      provider,
      conversations: f.conversations,
      usage: f.usage,
      tools: createRinovyxRinaToolRegistry(f.catalog),
      authorize: async () => true
    });
    const result = await runtime.turn(principal, {
      tenantId, subjectId, conversationId, message: "محصولاتم را جست‌وجو کن."
    });
    expect(result.status).toBe("pending_reconciliation");
    expect(f.catalog.search).not.toHaveBeenCalled();
    expect(f.conversations.save).not.toHaveBeenCalled();
  });

  it("uses a private local Ollama-compatible endpoint and parses function calls", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      id: "chatcmpl-1",
      choices: [{ message: {
        role: "assistant",
        content: null,
        tool_calls: [{
          id: "call-1", type: "function",
          function: { name: "catalog_search", arguments: "{\"query\":\"کیف\"}" }
        }]
      }}],
      usage: { prompt_tokens: 12, completion_tokens: 4 }
    }), { status: 200, headers: { "content-type": "application/json" } }));
    const provider = createRinovyxOpenAiCompatibleRinaProvider({
      baseUrl: "http://127.0.0.1:11434/v1",
      apiKey: "ollama",
      model: "qwen3:4b",
      fetcher: fetcher as unknown as typeof fetch
    });
    const result = await provider.complete({
      messages: [{ role: "user", content: "محصولاتم را پیدا کن." }],
      tools: [],
      signal: new AbortController().signal
    });
    expect(result.message.tool_calls?.[0]?.function.name).toBe("catalog_search");
    expect(result.inputTokens).toBe(12);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect((fetcher.mock.calls[0]?.[1] as RequestInit).redirect).toBe("error");
  });

  it("rejects remote HTTPS inference endpoints under the zero-AI-spend V1 policy", () => {
    expect(() => createRinovyxOpenAiCompatibleRinaProvider({
      baseUrl: "https://inference.example/v1",
      apiKey: "test",
      model: "qwen3:4b"
    })).toThrow();
  });

  it("rejects public plain-HTTP inference endpoints", () => {
    expect(() => createRinovyxOpenAiCompatibleRinaProvider({
      baseUrl: "http://203.0.113.10:11434/v1",
      apiKey: "test",
      model: "qwen3:4b"
    })).toThrow();
  });
});
