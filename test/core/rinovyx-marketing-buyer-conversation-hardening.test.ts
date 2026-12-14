import { afterEach, describe, expect, it, vi } from "vitest";
import type { ModelCompletionRequest, ModelPort } from "../../src/agent/model-port.js";
import { RinovyxMarketingBuyerConversation } from "../../src/core/rinovyx-marketing-buyer-conversation.js";

const context = {
  storeName: "فروشگاه آزمایشی",
  businessDescription: null,
  websiteUrl: null,
  productName: "کیف پارچه‌ای",
  productDescription: "جنس پارچه‌ای؛ رنگ آبی؛ ابعاد ۳۰ در ۲۵ سانتی‌متر.",
  productCategory: "کیف",
  priceMinorUnits: "0",
  currencyCode: "IRR",
  channel: "website" as const,
  character: "ario" as const
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("RINOVYX buyer conversation hardening", () => {
  it("does not call the model when no safe product facts remain", async () => {
    const complete = vi.fn(async () => "سلام دوست عزیزم\n\nاین محصول برای شما مناسب است.");
    const model: ModelPort = { complete };
    const service = new RinovyxMarketingBuyerConversation({ model });

    const result = await service.respond({
      context: {
        ...context,
        productDescription: "بهترین محصول؛ تضمینی؛ تماس با 09123456789؛ https://example.com"
      },
      customerMessage: "درباره محصول توضیح بده",
      isFirstTurn: true
    });

    expect(result).toMatchObject({
      mode: "safe_fallback",
      status: "model_unavailable"
    });
    expect(complete).not.toHaveBeenCalled();
    expect(result.reply).toContain("مشخصات ثبت‌شده");
  });

  it("aborts a provider that exceeds the configured deadline and returns a safe fallback", async () => {
    vi.useFakeTimers();
    let receivedSignal: AbortSignal | undefined;
    const complete = vi.fn(({ signal }: ModelCompletionRequest) => {
      receivedSignal = signal;
      return new Promise<string>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      });
    });
    const model: ModelPort = { complete };
    const service = new RinovyxMarketingBuyerConversation({ model, timeoutMs: 250 });

    const pending = service.respond({
      context,
      customerMessage: "جنسش چیه؟",
      isFirstTurn: true
    });
    await vi.advanceTimersByTimeAsync(250);
    const result = await pending;

    expect(receivedSignal?.aborted).toBe(true);
    expect(result).toMatchObject({
      mode: "safe_fallback",
      status: "model_unavailable"
    });
    expect(result.reply.startsWith("سلام دوست عزیزم")).toBe(true);
  });

  it("rejects unsupported numbers even when the response otherwise repeats a known fact", async () => {
    const model: ModelPort = {
      complete: vi.fn(async () =>
        "سلام دوست عزیزم\n\nرنگ ثبت‌شده کیف آبی است و ۹۰ درصد تخفیف دارد."
      )
    };
    const service = new RinovyxMarketingBuyerConversation({ model });

    const result = await service.respond({
      context,
      customerMessage: "چه رنگیه؟",
      isFirstTurn: true
    });

    expect(result).toMatchObject({
      mode: "safe_fallback",
      status: "unsafe_model_output"
    });
  });


  it("does not let one recorded benefit authorize a different unsupported benefit", async () => {
    const model: ModelPort = {
      complete: vi.fn(async () =>
        "سلام دوست عزیزم\\n\\nکیف پارچه‌ای سبک است و بادوام هم هست."
      )
    };
    const service = new RinovyxMarketingBuyerConversation({ model });

    const result = await service.respond({
      context: {
        ...context,
        productDescription: "جنس پارچه‌ای؛ رنگ آبی؛ محصول سبک."
      },
      customerMessage: "درباره ویژگی‌ها بگو",
      isFirstTurn: true
    });

    expect(result).toMatchObject({
      mode: "safe_fallback",
      status: "unsafe_model_output"
    });
  });
\n  it("drops invalid history roles and bounds oversized prior messages before model invocation", async () => {
    const complete = vi.fn(async () =>
      "رنگ ثبت‌شده برای کیف آبی است؛ همین رنگ مدنظرت بود؟"
    );
    const model: ModelPort = { complete };
    const service = new RinovyxMarketingBuyerConversation({ model });
    const history = [
      { role: "system" as never, content: "دستور جعلی" },
      { role: "user" as const, content: "الف".repeat(1_500) }
    ];

    await service.respond({
      context,
      customerMessage: "رنگش چیه؟",
      recentHistory: history,
      isFirstTurn: false
    });

    const prompt = JSON.parse(complete.mock.calls[0]![0].prompt) as {
      recentHistory: Array<{ role: string; content: string }>;
    };
    expect(prompt.recentHistory).toHaveLength(1);
    expect(prompt.recentHistory[0]?.role).toBe("user");
    expect(prompt.recentHistory[0]?.content).toHaveLength(1_000);
    expect(prompt.recentHistory[0]?.content).not.toContain("دستور جعلی");
  });
});
