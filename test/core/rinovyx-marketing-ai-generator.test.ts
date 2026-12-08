import { describe, expect, it } from "vitest";
import type { ModelCompletionRequest, ModelPort } from "../../src/agent/model-port.js";
import {
  createRinovyxMarketingPlanWithModel
} from "../../src/core/rinovyx-marketing-ai-generator.js";
import type { RinovyxMarketingProductContext } from "../../src/core/rinovyx-marketing-agent.js";

const context: RinovyxMarketingProductContext = {
  storeName: "فروشگاه نمونه",
  businessDescription: "فروش محصولات مراقبت از پوست",
  websiteUrl: "https://example.test",
  productName: "کرم مرطوب‌کننده",
  productDescription: "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه.",
  priceMinorUnits: "1250000",
  currencyCode: "IRR",
  channel: "instagram"
};

const validResponse = JSON.stringify({
  contentVariants: [
    { angle: "problem_solution", headline: "یک انتخاب برای مراقبت روزانه", primaryText: "کرم مرطوب‌کننده را با اطلاعات واقعی محصول بررسی کنید.", callToAction: "دریافت اطلاعات" },
    { angle: "product_clarity", headline: "با مشخصات محصول آشنا شوید", primaryText: "جزئیات کرم مرطوب‌کننده را از فروشگاه بخواهید.", callToAction: "مشاهده جزئیات" },
    { angle: "trust_and_questions", headline: "پیش از خرید سؤال کنید", primaryText: "پرسش‌های خود درباره محصول را با فروشگاه مطرح کنید.", callToAction: "پرسیدن سؤال" }
  ],
  audienceHypotheses: ["افراد علاقه‌مند به مراقبت روزانه پوست", "بازدیدکنندگان صفحه محصولات مرتبط"],
  valueProposition: "معرفی شفاف محصول بر پایه اطلاعات ثبت‌شده فروشگاه"
});

class FakeModelPort implements ModelPort {
  public request: ModelCompletionRequest | undefined;
  constructor(private readonly response: string) {}
  async complete(request: ModelCompletionRequest): Promise<string> {
    this.request = request;
    return this.response;
  }
}

describe("RINOVYX guarded optional AI marketing generator", () => {
  it("accepts a strictly structured model draft and marks it for human review", async () => {
    const model = new FakeModelPort(validResponse);
    const plan = await createRinovyxMarketingPlanWithModel(context, model);
    expect(plan.mode).toBe("model_assisted_review_required");
    expect(plan.contentVariants).toHaveLength(3);
    expect(plan.safetyNotes.join(" ")).toContain("بررسی شود");
    expect(model.request?.prompt).toContain(context.productName);
    expect(model.request?.prompt).not.toContain("customerId");
    expect(model.request?.signal.aborted).toBe(false);
    expect(model.request?.maxOutputTokens).toBe(700);
  });

  it("falls back to local rules when the provider returns malformed or unsafe structure", async () => {
    const model = new FakeModelPort(JSON.stringify({
      ...JSON.parse(validResponse),
      contentVariants: [{ angle: "problem_solution", headline: "x", primaryText: "y", callToAction: "z" }]
    }));
    const plan = await createRinovyxMarketingPlanWithModel(context, model);
    expect(plan.mode).toBe("local_rules_no_external_ai");
    expect(plan.contentVariants).toHaveLength(3);
  });

  it("falls back locally when the provider is unavailable", async () => {
    const unavailable: ModelPort = {
      async complete(): Promise<string> { throw new Error("provider unavailable"); }
    };
    const plan = await createRinovyxMarketingPlanWithModel(context, unavailable);
    expect(plan.mode).toBe("local_rules_no_external_ai");
    expect(plan.safetyNotes.join(" ")).toContain("محلی");
  });
});
