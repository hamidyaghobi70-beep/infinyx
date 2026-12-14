import { afterEach, describe, expect, it, vi } from "vitest";
import { generateRinovyxMarketingLanguage } from "../../src/core/rinovyx-marketing-language-model.js";

const context = {
  storeName: "فروشگاه نمونه",
  businessDescription: "فروش پوشاک",
  websiteUrl: "https://shop.rinovyx.ir",
  productName: "مانتو",
  productDescription: "مانتو با پارچه نخی و دوخت روزمره",
  productCategory: "پوشاک",
  priceMinorUnits: "1250000",
  currencyCode: "IRR",
  channel: "instagram" as const,
  character: "rina" as const
};

const validOutput = {
  caption: "سلام دوست عزیزم\n\nاین مانتو با پارچه نخی برای استفاده روزمره معرفی شده است.",
  variants: [
    "سلام دوست عزیزم\n\nجزئیات ثبت‌شده این مانتو را بررسی کن.",
    "سلام دوست عزیزم\n\nبرای آشنایی بیشتر توضیحات محصول را بخوان.",
    "سلام دوست عزیزم\n\nشرایط ثبت‌شده فروشگاه را پیش از انتخاب ببین."
  ],
  variantAngles: ["معرفی", "اطلاعات", "بررسی"],
  callToAction: "برای دیدن جزئیات محصول، صفحه فروشگاه را بررسی کن."
};

describe("RINOVYX marketing language model adapter", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("does not call a provider when configuration is incomplete", async () => {
    vi.stubEnv("RINOVYX_MARKETING_LLM_BASE_URL", "");
    vi.stubEnv("RINOVYX_MARKETING_LLM_API_KEY", "");
    vi.stubEnv("RINOVYX_MARKETING_LLM_MODEL", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(generateRinovyxMarketingLanguage(context)).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("accepts a structurally valid Persian response", async () => {
    vi.stubEnv("RINOVYX_MARKETING_LLM_BASE_URL", "https://provider.example/v1");
    vi.stubEnv("RINOVYX_MARKETING_LLM_API_KEY", "test-secret");
    vi.stubEnv("RINOVYX_MARKETING_LLM_MODEL", "test-model");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: JSON.stringify(validOutput) } }] })
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(generateRinovyxMarketingLanguage(context)).resolves.toEqual(validOutput);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe("https://provider.example/v1/chat/completions");
    expect(fetchMock.mock.calls[0][1].redirect).toBe("error");
    expect(JSON.stringify(fetchMock.mock.calls[0][1].body)).not.toContain("shop.rinovyx.ir");
  });

  it("rejects malformed or unsafe provider output", async () => {
    vi.stubEnv("RINOVYX_MARKETING_LLM_BASE_URL", "https://provider.example/v1");
    vi.stubEnv("RINOVYX_MARKETING_LLM_API_KEY", "test-secret");
    vi.stubEnv("RINOVYX_MARKETING_LLM_MODEL", "test-model");
    const unsafe = { ...validOutput, caption: "سلام دوست عزیزم\n\nدرمان قطعی با این محصول" };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: JSON.stringify(unsafe) } }] })
    }));
    await expect(generateRinovyxMarketingLanguage(context)).resolves.toBeNull();
  });

  it("falls back on provider HTTP failures", async () => {
    vi.stubEnv("RINOVYX_MARKETING_LLM_BASE_URL", "https://provider.example/v1");
    vi.stubEnv("RINOVYX_MARKETING_LLM_API_KEY", "test-secret");
    vi.stubEnv("RINOVYX_MARKETING_LLM_MODEL", "test-model");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 503 }));
    await expect(generateRinovyxMarketingLanguage(context)).resolves.toBeNull();
  });
});
