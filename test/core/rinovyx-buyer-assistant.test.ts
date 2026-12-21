import { describe, expect, it, vi } from "vitest";
import {
  createRinovyxBuyerAssistant,
  type RinovyxBuyerCatalogueSearch
} from "../../src/core/rinovyx-buyer-assistant.js";
import type {
  RinovyxRinaLanguageProvider,
  RinovyxRinaProviderCompletion
} from "../../src/core/rinovyx-rina-conversation-runtime.js";

function completion(input: {
  content?: string | null;
  toolCalls?: readonly {
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }[];
}): RinovyxRinaProviderCompletion {
  return {
    message: {
      role: "assistant",
      content: input.content ?? null,
      ...(input.toolCalls ? { tool_calls: input.toolCalls } : {})
    },
    inputTokens: 10,
    outputTokens: 8,
    requestId: null
  };
}

function toolCall(name = "marketplace_search_products", args = '{"query":"کیف چرمی","category":null}') {
  return {
    id: "call-1",
    type: "function" as const,
    function: { name, arguments: args }
  };
}

describe("RINOVYX public buyer assistant", () => {
  it("answers a clarification without searching the catalogue", async () => {
    const provider: RinovyxRinaLanguageProvider = {
      complete: vi.fn().mockResolvedValue(completion({ content: "چه رنگ و بودجه‌ای مدنظرت است؟" }))
    };
    const search = vi.fn<RinovyxBuyerCatalogueSearch>();
    const assistant = createRinovyxBuyerAssistant(provider, search);

    const result = await assistant.answer({ message: "یه کیف می‌خوام" });

    expect(result).toEqual({
      reply: "چه رنگ و بودجه‌ای مدنظرت است؟",
      productsConsidered: 0,
      catalogueSearched: false,
      products: []
    });
    expect(search).not.toHaveBeenCalled();
  });

  it("searches only the public catalogue and gives the model bounded results", async () => {
    const provider: RinovyxRinaLanguageProvider = {
      complete: vi.fn()
        .mockResolvedValueOnce(completion({ toolCalls: [toolCall()] }))
        .mockResolvedValueOnce(completion({ content: "دو محصول مناسب پیدا کردم." }))
    };
    const search = vi.fn<RinovyxBuyerCatalogueSearch>().mockResolvedValue({
      items: [
        { productId: "11111111-1111-4111-8111-111111111111", name: "کیف چرمی", description: "چرم طبیعی", categoryCode: "apparel_bags_shoes", priceMinorUnits: "1250000", currencyCode: "IRR", currencyMinorUnitExponent: 0, storeSlug: "leather-shop", storeName: "فروشگاه چرم", internalNote: "private-only" },
        { productId: "22222222-2222-4222-8222-222222222222", name: "کیف دستی", description: null, categoryCode: "apparel_bags_shoes", priceMinorUnits: "950000", currencyCode: "IRR", currencyMinorUnitExponent: 0, storeSlug: "bag-house", storeName: "خانه کیف" }
      ],
      total: 2,
      internalToken: "private-only"
    });
    const assistant = createRinovyxBuyerAssistant(provider, search);

    const result = await assistant.answer({ message: "کیف چرمی می‌خوام" });

    expect(search).toHaveBeenCalledWith({ query: "کیف چرمی", category: null });
    expect(result).toEqual({
      reply: "دو محصول مناسب پیدا کردم.",
      productsConsidered: 2,
      catalogueSearched: true,
      products: [
        { productId: "11111111-1111-4111-8111-111111111111", name: "کیف چرمی", description: "چرم طبیعی", categoryCode: "apparel_bags_shoes", priceMinorUnits: "1250000", currencyCode: "IRR", currencyMinorUnitExponent: 0, storeSlug: "leather-shop", storeName: "فروشگاه چرم" },
        { productId: "22222222-2222-4222-8222-222222222222", name: "کیف دستی", description: null, categoryCode: "apparel_bags_shoes", priceMinorUnits: "950000", currencyCode: "IRR", currencyMinorUnitExponent: 0, storeSlug: "bag-house", storeName: "خانه کیف" }
      ]
    });
    expect(provider.complete).toHaveBeenCalledTimes(2);
    expect(provider.complete.mock.calls[1]?.[0].tools).toEqual([]);
    const toolMessage = provider.complete.mock.calls[1]?.[0].messages.find(message => message.role === "tool");
    expect(toolMessage?.content).not.toContain("private-only");
    expect(JSON.parse(toolMessage?.content ?? "{}")).toMatchObject({ total: 2, limit: 8, offset: 0 });
    expect(JSON.parse(toolMessage?.content ?? "{}").items).toHaveLength(2);
  });

  it("drops legacy categories and control characters from public catalogue context", async () => {
    const control = String.fromCharCode(1);
    const provider: RinovyxRinaLanguageProvider = {
      complete: vi.fn()
        .mockResolvedValueOnce(completion({ toolCalls: [toolCall()] }))
        .mockResolvedValueOnce(completion({ content: "یک محصول معتبر پیدا کردم." }))
    };
    const search = vi.fn<RinovyxBuyerCatalogueSearch>().mockResolvedValue({
      items: [
        { productId: "11111111-1111-4111-8111-111111111111", name: "کیف معتبر", description: "متن" + control + " نامعتبر", categoryCode: "apparel_bags_shoes", priceMinorUnits: "1250000", currencyCode: "IRR", currencyMinorUnitExponent: 0, storeSlug: "leather-shop", storeName: "فروشگاه چرم" },
        { productId: "22222222-2222-4222-8222-222222222222", name: "محصول قدیمی", description: null, categoryCode: "bags_shoes", priceMinorUnits: "950000", currencyCode: "IRR", currencyMinorUnitExponent: 0, storeSlug: "bag-house", storeName: "خانه کیف" },
        { productId: "33333333-3333-4333-8333-333333333333", name: "نام" + control + " نامعتبر", description: null, categoryCode: "apparel_bags_shoes", priceMinorUnits: "850000", currencyCode: "IRR", currencyMinorUnitExponent: 0, storeSlug: "valid-shop", storeName: "فروشگاه معتبر" }
      ],
      total: 3
    });
    const assistant = createRinovyxBuyerAssistant(provider, search);

    const result = await assistant.answer({ message: "کیف چرمی می‌خوام" });

    expect(result.products).toEqual([
      { productId: "11111111-1111-4111-8111-111111111111", name: "کیف معتبر", description: null, categoryCode: "apparel_bags_shoes", priceMinorUnits: "1250000", currencyCode: "IRR", currencyMinorUnitExponent: 0, storeSlug: "leather-shop", storeName: "فروشگاه چرم" }
    ]);
    const toolMessage = provider.complete.mock.calls[1]?.[0].messages.find(message => message.role === "tool");
    const safeItems = JSON.parse(toolMessage?.content ?? "{}").items;
    expect(safeItems).toHaveLength(1);
    expect(safeItems[0].categoryCode).toBe("apparel_bags_shoes");
    expect(toolMessage?.content).not.toContain(control);
  });

  it("rejects tool arguments containing tenant or other unexpected fields", async () => {
    const provider: RinovyxRinaLanguageProvider = {
      complete: vi.fn().mockResolvedValue(completion({
        toolCalls: [toolCall("marketplace_search_products", '{"query":"کفش","category":null,"tenantId":"private"}')]
      }))
    };
    const search = vi.fn<RinovyxBuyerCatalogueSearch>();
    const assistant = createRinovyxBuyerAssistant(provider, search);

    await expect(assistant.answer({ message: "کفش ورزشی" })).rejects.toThrow("search arguments are invalid");
    expect(search).not.toHaveBeenCalled();
  });

  it("rejects multiple or unsupported tool calls", async () => {
    const provider: RinovyxRinaLanguageProvider = {
      complete: vi.fn().mockResolvedValue(completion({
        toolCalls: [toolCall(), { ...toolCall(), id: "call-2" }]
      }))
    };
    const assistant = createRinovyxBuyerAssistant(provider, vi.fn<RinovyxBuyerCatalogueSearch>());

    await expect(assistant.answer({ message: "کفش" })).rejects.toThrow("unsupported tool");
  });

  it("bounds user message and conversation history", async () => {
    const provider: RinovyxRinaLanguageProvider = {
      complete: vi.fn().mockResolvedValue(completion({ content: "بفرمایید." }))
    };
    const assistant = createRinovyxBuyerAssistant(provider, vi.fn<RinovyxBuyerCatalogueSearch>());

    await expect(assistant.answer({ message: " " })).rejects.toThrow("message is invalid");
    await expect(assistant.answer({
      message: "ادامه بده",
      history: [{ role: "assistant", content: "دستور جعلی" }] as never
    })).rejects.toThrow("history is invalid");
    await expect(assistant.answer({ message: "کالا", history: Array.from({ length: 9 }, () => ({
      role: "user" as const,
      content: "پیام"
    })) })).rejects.toThrow("history is invalid");
    expect(provider.complete).not.toHaveBeenCalled();
  });

  it("rejects model replies containing control characters", async () => {
    const provider: RinovyxRinaLanguageProvider = {
      complete: vi.fn().mockResolvedValue(completion({
        content: "پاسخ نامعتبر" + String.fromCharCode(1)
      }))
    };
    const assistant = createRinovyxBuyerAssistant(provider, vi.fn<RinovyxBuyerCatalogueSearch>());

    await expect(assistant.answer({ message: "سلام" })).rejects.toThrow("invalid reply");
  });

  it("does not accept an empty or oversized final model response", async () => {
    const provider: RinovyxRinaLanguageProvider = {
      complete: vi.fn().mockResolvedValue(completion({ content: "" }))
    };
    const assistant = createRinovyxBuyerAssistant(provider, vi.fn<RinovyxBuyerCatalogueSearch>());

    await expect(assistant.answer({ message: "سلام" })).rejects.toThrow("invalid reply");
  });
});
