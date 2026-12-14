import { describe, expect, it, vi } from "vitest";
import type { ModelPort } from "../../src/agent/model-port.js";
import { RinovyxLocalAgentOrchestrator } from "../../src/core/rinovyx-local-agent-orchestrator.js";

const context = {
  storeName: "فروشگاه نمونه",
  businessDescription: null,
  websiteUrl: "https://shop.rinovyx.ir/",
  productName: "مانتو کتان",
  productDescription: "پارچه کتان؛ قد ۷۰ سانتی‌متر.",
  productCategory: "پوشاک",
  priceMinorUnits: "1250000",
  currencyCode: "IRR",
  channel: "instagram" as const,
  character: "ario" as const
};

describe("single marketing agent buyer conversation composition", () => {
  it("routes buyer turns through the same injected model port used by the marketing generator", async () => {
    const complete = vi.fn(async () => "سلام دوست عزیزم\n\nپارچه کتان برای این مانتو ثبت شده است. درباره اندازه هم پرسشی داری؟");
    const model: ModelPort = { complete };
    const orchestrator = new RinovyxLocalAgentOrchestrator(model);
    const result = await orchestrator.respondToBuyer({
      context,
      customerMessage: "جنسش چیه؟",
      isFirstTurn: true
    });
    expect(result).toMatchObject({ mode: "model_generated", status: "completed" });
    expect(result.reply).toContain("پارچه کتان");
    expect(complete).toHaveBeenCalledOnce();
  });

  it("keeps the default composition local-only and does not attempt an external call", async () => {
    const orchestrator = new RinovyxLocalAgentOrchestrator();
    const result = await orchestrator.respondToBuyer({
      context,
      customerMessage: "قیمتش چنده؟",
      isFirstTurn: true
    });
    expect(result).toMatchObject({ mode: "safe_fallback", status: "model_unavailable" });
    expect(result.reply).toContain("قیمت روی کارت همین محصول در ویترین");
  });
});
