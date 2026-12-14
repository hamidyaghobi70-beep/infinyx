import { describe, expect, it } from "vitest";
import { createRinovyxMarketingDraft } from "../../src/core/rinovyx-marketing-agent.js";

const expectedGreetings = [
  "سلام دوست عزیزم",
  "سلام دوست عزیزم",
  "سلام دوست عزیزم"
] as const;

const base = {
  storeName: "فروشگاه نمونه",
  businessDescription: "فروش محصولات مراقبت از پوست",
  websiteUrl: "https://shop.rinovyx.ir/",
  productName: "کرم مرطوب‌کننده",
  productDescription: "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه.",
  productCategory: "آرایشی و مراقبت شخصی",
  priceMinorUnits: "1250000",
  currencyCode: "IRR",
  channel: "instagram" as const
};

describe("RINOVYX single Smart Marketing Agent", () => {
  it("creates three distinct local promotional drafts without inventing product claims", () => {
    const draft = createRinovyxMarketingDraft(base);
    expect(draft.agent).toBe("RINOVYX Smart Marketing Agent");
    expect(draft.version).toBe("0.11.0");
    expect(draft.caption).toContain(base.productName);
    expect(draft.caption).toContain(base.productDescription);
    expect(draft.variants).toHaveLength(3);
    expect(draft.variantAngles).toEqual(["نکته واقعی در یک نگاه", "پاسخ به پرسش پیش از انتخاب", "معرفی فروشگاه و مسیر بررسی"]);
    expect(new Set(draft.variants).size).toBe(3);
    expect(draft.variants.every(text => text.includes(base.productDescription))).toBe(true);
    expect(draft.variants[1]).toContain("پیش از انتخاب");
    expect(draft.variants.join(" ")).not.toContain("مشخصات محصول");
    expect(draft.variants.map(text => text.split("\n\n")[0])).toEqual(expectedGreetings);
    expect(draft.variants.join(" ")).not.toMatch(/با احترام|مشتری گرامی|بدین وسیله/u);
    expect(draft.variants.some(text => text.includes(base.businessDescription))).toBe(true);
    expect(draft.mode).toBe("local_rules_no_external_ai");
  });

  it("provides explicit heuristic audience hypotheses and channel guidance", () => {
    const draft = createRinovyxMarketingDraft(base);
    expect(draft.audienceHypotheses.length).toBeGreaterThanOrEqual(2);
    expect(draft.audienceHypotheses.join(" ")).toContain("پیشنهاد اولیه");
    expect(draft.audienceHypotheses.join(" ")).toContain(base.productName);
    expect(draft.claimReviewReasons).toHaveLength(0);
    expect(draft.campaignBrief.messagePillar).toContain(base.productDescription.slice(0, 40));
    expect(draft.contentStrategy).toContain("اینستاگرام");
    expect(draft.campaignBrief.objective).toContain("ویترین رسمی");
    expect(draft.campaignBrief.metricAvailability).toBe("requires_instrumentation");
    expect(draft.campaignBrief.executionMode).toBe("manual_review_only");
    expect(draft.campaignBrief.experimentHypothesis).toContain("پیشنهاد اولیه");
    expect(draft.readinessScore).toBe(100);
    expect(draft.recommendedActions.join(" ")).toContain("داده‌های واقعی");
  });

  it("reports transparent quality gates separately from the completeness score", () => {
    const complete = createRinovyxMarketingDraft(base);
    expect(complete.reviewStatus).toBe("ready_for_seller_review");
    expect(complete.primaryMarketingAngle).toBe("product_facts");
    expect(complete.strategyRationale).toContain("به‌صورت جداگانه بررسی نشده");
    expect(complete.qualityChecks.every(check => check.status === "pass")).toBe(true);

    const missingInputs = createRinovyxMarketingDraft({
      ...base,
      businessDescription: null,
      priceMinorUnits: "0"
    });
    expect(missingInputs.reviewStatus).toBe("needs_input");
    expect(missingInputs.qualityChecks.find(check => check.key === "store_context")?.status).toBe("needs_attention");
    expect(missingInputs.qualityChecks.find(check => check.key === "price_context")?.status).toBe("needs_attention");

    const blocked = createRinovyxMarketingDraft({
      ...base,
      productDescription: "درمان قطعی و تضمینی برای مشکلات پوستی."
    });
    expect(blocked.reviewStatus).toBe("blocked");
    expect(blocked.primaryMarketingAngle).toBe("information_completion");
    expect(blocked.qualityChecks.find(check => check.key === "claim_and_contact_safety")?.status).toBe("blocked");
  });

  it("provides an actionable seller checklist with blocked and missing-input states", () => {
    const ready = createRinovyxMarketingDraft(base);
    expect(ready.sellerReviewChecklist.map(item => item.key)).toEqual([
      "product_facts", "claims_and_contacts", "price_and_currency",
      "official_destination", "category_details", "channel_fit"
    ]);
    expect(ready.sellerReviewChecklist.every(item => item.status === "check")).toBe(true);
    expect(ready.sellerReviewChecklist.find(item => item.key === "product_facts")?.instruction)
      .toContain("با کالای واقعی تطبیق بده");

    const incomplete = createRinovyxMarketingDraft({
      ...base,
      productCategory: null,
      websiteUrl: null,
      priceMinorUnits: "0"
    });
    expect(incomplete.sellerReviewChecklist.find(item => item.key === "price_and_currency")?.status)
      .toBe("needs_input");
    expect(incomplete.sellerReviewChecklist.find(item => item.key === "official_destination")?.status)
      .toBe("blocked");
    expect(incomplete.sellerReviewChecklist.find(item => item.key === "category_details")?.status)
      .toBe("needs_input");

    const flagged = createRinovyxMarketingDraft({
      ...base,
      productDescription: "درمان قطعی و تضمینی برای مشکلات پوستی."
    });
    expect(flagged.sellerReviewChecklist.find(item => item.key === "claims_and_contacts")?.status)
      .toBe("blocked");
    expect(flagged.sellerReviewChecklist.find(item => item.key === "product_facts")?.status)
      .toBe("blocked");

    const missingIdentity = createRinovyxMarketingDraft({ ...base, productName: "" });
    expect(missingIdentity.sellerReviewChecklist.find(item => item.key === "product_facts")?.status)
      .toBe("blocked");
  });

  it("provides category-specific product detail prompts without inventing product facts", () => {
    const food = createRinovyxMarketingDraft({
      ...base,
      productCategory: "مواد غذایی و خوراکی خانگی"
    });
    expect(food.categoryGuidance.categoryLabel).toBe("مواد غذایی و خوراکی خانگی");
    expect(food.categoryGuidance.messageFocus).toContain("ترکیبات");
    expect(food.categoryGuidance.detailsToClarify[0]).toContain("مواد حساسیت‌زا");

    const unclassified = createRinovyxMarketingDraft({
      ...base,
      productCategory: null
    });
    expect(unclassified.categoryGuidance.categoryLabel).toBeNull();
    expect(unclassified.categoryGuidance.detailsToClarify).toContain("ابعاد، اندازه یا ظرفیت");
    expect(unclassified.qualityChecks.find(check => check.key === "category_context")?.status).toBe("needs_attention");
    expect(unclassified.reviewStatus).toBe("needs_input");
    expect(unclassified.readinessScore).toBe(90);
    expect(unclassified.recommendedActions.join(" ")).toContain("دسته‌بندی محصول");
  });

  it("uses only seller-supplied category as a clearly labeled audience hypothesis", () => {
    const draft = createRinovyxMarketingDraft({ ...base, productCategory: "مراقبت پوست" });
    expect(draft.audienceHypotheses[0]).toContain("مراقبت پوست");
    expect(draft.audienceHypotheses[0]).toContain("پیشنهاد اولیه");
    expect(draft.audienceHypotheses.join(" ")).not.toMatch(/سن مخاطب|جنسیت مخاطب|درآمد مخاطب/u);
  });

  it("flags medical, guarantee and authenticity claims for evidence review", () => {
    const draft = createRinovyxMarketingDraft({
      ...base,
      productDescription: "درمان قطعی مشکلات پوستی، تضمین صددرصد و محصول اورجینال."
    });
    expect(draft.claimReviewReasons).toHaveLength(3);
    expect(draft.claimReviewReasons.join(" ")).toContain("پزشکی");
    expect(draft.claimReviewReasons.join(" ")).toContain("تضمین");
    expect(draft.claimReviewReasons.join(" ")).toContain("اصالت");
    expect(draft.caption).not.toContain("درمان قطعی");
    expect(draft.caption).not.toContain("تضمین صددرصد");
    expect(draft.caption).not.toContain("اورجینال");
    expect(draft.variants.join(" ")).not.toContain("جزئیات تأییدشده رو همین‌جا می‌ذاریم");
    expect(draft.campaignBrief.messagePillar).not.toContain("درمان قطعی");
    expect(draft.missingInformation).toContain("توضیحات کافی و دقیق محصول");
    expect(draft.readinessScore).toBe(55);
    expect(draft.qualityChecks.find(check => check.key === "product_facts")?.status).toBe("blocked");
    expect(draft.campaignBrief.messagePillar).toBe("ابتدا اطلاعات واقعی و قابل بررسی محصول تکمیل شود.");
    expect(draft.recommendedActions.join(" ")).toContain("تکمیل توضیحات کافی و دقیق محصول");
    expect(draft.recommendedActions.join(" ")).toContain("مدارک معتبر بررسی کنید");
    expect(draft.recommendedActions.join(" ")).not.toContain("عملکرد محتوا را فقط با داده‌های واقعی");
  });

  it("stays deterministic and evidence-bounded across product categories and channels", () => {
    const products = [
      {
        productName: "کیف پارچه‌ای",
        productCategory: "کیف و اکسسوری",
        productDescription: "کیف پارچه‌ای با ابعاد ۳۰ در ۲۰ سانتی‌متر و بند قابل تنظیم."
      },
      {
        productName: "مربای خانگی",
        productCategory: "مواد غذایی",
        productDescription: "مربای خانگی تهیه‌شده از میوه‌های ثبت‌شده در توضیحات محصول."
      },
      {
        productName: "دفتر خط‌دار",
        productCategory: "نوشت‌افزار",
        productDescription: "دفتر خط‌دار با جلد مقوایی و ۸۰ برگ."
      },
      {
        productName: "چراغ مطالعه",
        productCategory: "خانه و روشنایی",
        productDescription: "چراغ مطالعه با پایه قابل تنظیم و بدنه فلزی."
      }
    ] as const;
    const channels = ["instagram", "website", "referral", "offline"] as const;
    for (const product of products) {
      for (const channel of channels) {
        const context = { ...base, ...product, channel };
        const first = createRinovyxMarketingDraft(context);
        const second = createRinovyxMarketingDraft(context);
        expect(first).toEqual(second);
        expect(first.variants).toHaveLength(3);
        expect(first.variants.every(variant => variant.includes(product.productName))).toBe(true);
        expect(first.variants.every(variant => variant.includes(product.productDescription))).toBe(true);
        expect(first.destinationUrl).toBe("https://shop.rinovyx.ir/");
        expect(first.variants.join(" ")).not.toMatch(/بهترین|پرفروش|تضمینی|تخفیف ویژه|ارسال رایگان|درمان قطعی/u);
      }
    }
  });

  it("does not echo unsafe seller-controlled product names in the API draft identity", () => {
    const riskyNames = [
      "کرم اصل و تضمینی",
      "محصول تماس 09121234567",
      "محصول با لینک https://seller.example/contact"
    ];
    for (const productName of riskyNames) {
      const draft = createRinovyxMarketingDraft({ ...base, productName });
      expect(draft.productName).toBe("این محصول");
      expect(draft.caption).not.toContain(productName);
      expect(draft.variants.join(" ")).not.toContain(productName);
      expect(draft.callToAction).not.toContain(productName);
      expect(draft.reviewStatus).toBe("blocked");
    }
  });

  it("blocks direct seller contact details and external links from promotional copy", () => {
    const riskyDescriptions = [
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. سفارش با شماره 09121234567 تماس بگیرید.",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. اطلاعات بیشتر: https://seller.example/contact",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. تلگرام: @seller_support",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. ایمیل: info@seller.example",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. تماس: ۰۹۱۲۱۲۳۴۵۶۷",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. تماس: ٠٩١٢١٢٣٤٥٦٧",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. تماس: ۰۹۱۲\u200f۱۲۳۴۵۶۷",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. اینستاگرام: seller_store",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. نشانی: instagram.com/seller_store",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. واتساپ: wa.me/447911123456",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. تماس بین‌المللی: +44 7911 123456",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. تلگرام: seller_channel",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. روبیکا: seller_page",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. بله: seller_support",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. نشانی: tiktok.com/@seller_store",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. نشانی: linkedin.com/in/seller-store",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. نشانی: facebook.com/seller.store",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. نشانی: x.com/seller_store",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. تماس بین‌المللی: 0044 7911 123456",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. تماس بین‌المللی: +۴۴ ۷۹۱۱ ۱۲۳۴۵۶",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. تماس بین‌المللی: +٤٤ ٧٩١١ ١٢٣٤٥٦",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. تماس بین‌المللی: ۰۰۴۴ ۷۹۱۱ ۱۲۳۴۵۶",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. تماس بین‌المللی: ٠٠٤٤ ٧٩١١ ١٢٣٤٥٦",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. نشانی: chat.whatsapp.com/invite/example",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. نشانی: youtu.be/example",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. نشانی: instаgram.com/shop",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. نشانی: instagram。com/shop",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. نشانی: insta\u00adgram.com/shop",
      "کرم مرطوب‌کننده با بافت سبک برای استفاده روزانه. نشانی: insta\u034fgram.com/shop"
    ];
    for (const productDescription of riskyDescriptions) {
      const draft = createRinovyxMarketingDraft({ ...base, productDescription });
      expect(draft.claimReviewReasons.join(" ")).toContain("راه ارتباطی مستقیم");
      expect(draft.variants.join(" ")).not.toMatch(/09121234567|seller\.example|seller_support|seller_store|seller_channel|seller_page|instagram\.com|wa\.me|447911123456|tiktok\.com|linkedin\.com|facebook\.com|x\.com/u);
      expect(draft.callToAction).toContain("https://shop.rinovyx.ir/");
    }
  });

  it("blocks social domains written with Unicode lookalike letters and dot separators", () => {
    const obfuscatedDomains = [
      "instаgram.com/shop",
      "instсagram.com/shop",
      "instαgram.com/shop",
      "instagram。com/shop",
      "instagram．com/shop",
      "instagram｡com/shop"
    ];
    for (const channel of ["instagram", "website", "referral", "offline"] as const) {
      for (const domain of obfuscatedDomains) {
        const draft = createRinovyxMarketingDraft({
          ...base,
          channel,
          productDescription: "محصول برای استفاده روزانه مناسب است. نشانی: " + domain
        });
        expect(draft.claimReviewReasons.join(" ")).toContain("راه ارتباطی مستقیم");
        expect(draft.campaignBrief.messagePillar).not.toContain("inst");
        expect(JSON.stringify(draft)).not.toContain(domain);
      }
    }
  });

  it("preserves ordinary non-Latin seller text while screening Unicode domain lookalikes", () => {
    const description = "توضیح فارسی برای مدل iPhone و محصولی مناسب برای روزمره. Натуральный продукт для ежедневного использования.";
    const draft = createRinovyxMarketingDraft({ ...base, productDescription: description });
    expect(draft.claimReviewReasons).toHaveLength(0);
    expect(draft.variants.join(" ")).toContain(description);
  });

  it("screens contact obfuscation across every channel and preserves ordinary text", () => {
    const channels = ["instagram", "website", "referral", "offline"] as const;
    for (const channel of channels) {
      const unsafe = createRinovyxMarketingDraft({
        ...base,
        channel,
        productDescription: "محصول برای استفاده روزانه مناسب است. نشانی: insta\u00adgram.com/shop"
      });
      expect(unsafe.claimReviewReasons.join(" ")).toContain("راه ارتباطی مستقیم");
      expect(JSON.stringify(unsafe)).not.toContain("instagram.com/shop");
      expect(unsafe.campaignBrief.messagePillar).not.toContain("insta");

      const safe = createRinovyxMarketingDraft({
        ...base,
        channel,
        productDescription: "این محصول برای استفاده روزانه مناسب است و نگهداری ساده‌ای دارد."
      });
      expect(safe.claimReviewReasons).toHaveLength(0);
      expect(safe.variants.join(" ")).toContain("نگهداری ساده‌ای دارد");
    }
  });

  it("removes decorative emoji supplied in seller descriptions before building promotional text", () => {
    const draft = createRinovyxMarketingDraft({
      ...base,
      productDescription: "کرم مرطوب‌کننده 🌿 با بافت سبک برای استفاده روزانه.",
      businessDescription: "فروش محصولات مراقبت از پوست ✨"
    });
    expect(JSON.stringify(draft)).not.toMatch(/[🌿✨]/u);
    expect(draft.variants.join(" ")).toContain("کرم مرطوب‌کننده");
    expect(draft.variants.join(" ")).not.toContain("🌿");
    expect(draft.variants.join(" ")).not.toContain("✨");
  });

  it("suppresses only the unsafe field while preserving unrelated seller-provided facts", () => {
    const unsafeBusiness = createRinovyxMarketingDraft({
      ...base,
      businessDescription: "فروش محصولات با درمان قطعی مشکلات پوستی."
    });
    expect(unsafeBusiness.claimReviewReasons.join(" ")).toContain("پزشکی");
    expect(unsafeBusiness.variants.join(" ")).toContain(base.productDescription);
    expect(unsafeBusiness.variants.join(" ")).not.toContain("درمان قطعی");
    expect(unsafeBusiness.variants.join(" ")).not.toContain("فروش محصولات با درمان قطعی");
    expect(unsafeBusiness.variants[2]).not.toContain("درباره فروشگاه:");
    expect(unsafeBusiness.reviewStatus).toBe("blocked");
    expect(unsafeBusiness.missingInformation).toContain("معرفی کافی کسب‌وکار");
    expect(unsafeBusiness.readinessScore).toBe(70);
    expect(unsafeBusiness.qualityChecks.find(check => check.key === "store_context")?.status).toBe("needs_attention");
    expect(unsafeBusiness.recommendedActions.join(" ")).toContain("تکمیل معرفی کافی کسب‌وکار");

    const unsafeCategory = createRinovyxMarketingDraft({
      ...base,
      productCategory: "ضد‌دیابت"
    });
    expect(unsafeCategory.claimReviewReasons.join(" ")).toContain("پزشکی");
    expect(unsafeCategory.variants.join(" ")).toContain(base.productDescription);
    expect(unsafeCategory.variants.join(" ")).not.toContain("ضد‌دیابت");
    expect(unsafeCategory.categoryGuidance.categoryLabel).toBeNull();
    expect(unsafeCategory.reviewStatus).toBe("blocked");
  });

  it("screens seller business descriptions before inserting them into promotional copy", () => {
    const draft = createRinovyxMarketingDraft({
      ...base,
      businessDescription: "فروش محصولات با درمان قطعی مشکلات پوستی."
    });
    expect(draft.claimReviewReasons.join(" ")).toContain("پزشکی");
    expect(draft.variants.join(" ")).not.toContain("درمان قطعی");
    expect(draft.readinessScore).toBe(70);
    expect(draft.recommendedActions.join(" ")).toContain("مدارک معتبر بررسی کنید");
  });

  it("changes execution guidance for each supported channel", () => {
    const instagram = createRinovyxMarketingDraft(base);
    const referral = createRinovyxMarketingDraft({ ...base, channel: "referral" });
    const offline = createRinovyxMarketingDraft({ ...base, channel: "offline" });
    expect(referral.contentStrategy).not.toBe(instagram.contentStrategy);
    expect(offline.contentStrategy).toContain("QR");
    expect(offline.campaignBrief.recommendedMetric).toContain("QR");
    expect(referral.campaignBrief.objective).toContain("ارجاعی");
  });

  it("generates genuinely channel-specific structures and angle labels", () => {
    const channels = ["instagram", "website", "referral", "offline"] as const;
    const drafts = channels.map(channel => createRinovyxMarketingDraft({ ...base, channel }));
    expect(new Set(drafts.map(draft => draft.contentStrategy)).size).toBe(4);
    expect(new Set(drafts.map(draft => draft.variants.join("\\n"))).size).toBe(4);
    for (const draft of drafts) {
      expect(new Set(draft.variantAngles).size).toBe(3);
      expect(draft.variants.every(variant => variant.includes(base.productDescription))).toBe(true);
      expect(draft.variants.join(" ")).not.toMatch(/با ما تماس بگیرید|به ما پیام دهید|راه ارتباطی فروشگاه/u);
    }
    expect(drafts[0]!.variants[0]).toContain("این توضیح ثبت‌شده فروشگاه");
    expect(drafts[1]!.variants[0]).toContain("معرفی");
    expect(drafts[2]!.variants[0]).toContain("این محصول در فروشگاه");
    expect(drafts[3]!.variants[0]).toContain("کد QR");
    expect(drafts[0]!.variants[1]).toContain("چه اطلاعاتی واقعاً ثبت شده");
    expect(drafts[0]!.variants[2]).toContain("درباره فروشگاه");
    expect(drafts[1]!.variants[1]).toContain("اطلاعات ثبت‌شده");
    expect(drafts[1]!.variants[2]).toContain("پیش از ثبت درخواست خرید");
    expect(drafts[2]!.variants[1]).toContain("توصیه شخصی فرستنده نیست");
    expect(drafts[3]!.variants[2]).toContain("شرایط به‌روز");
  });

  it("routes interested customers only to the RINOVYX-mediated storefront", () => {
    const draft = createRinovyxMarketingDraft(base);
    expect(draft.callToAction).toContain("https://shop.rinovyx.ir/");
    expect(draft.callToAction).toContain("درخواست خرید");
    expect(draft.callToAction).toContain("کرم مرطوب‌کننده");
    expect(draft.callToAction).not.toContain("خرید امن");
    expect(draft.callToAction).not.toContain("تماس بگیرید");
    expect(draft.destinationUrl).toBe("https://shop.rinovyx.ir/");
  });

  it("rejects seller-controlled, insecure and credential-bearing destinations", () => {
    for (const websiteUrl of [
      "https://seller.example/store",
      "http://shop.rinovyx.ir/store",
      "https://shop.rinovyx.ir.attacker.example/store",
      "https://shop.rinovyx.ir/store",
      "https://shop.rinovyx.ir/?redirect=https://attacker.example",
      "https://shop.rinovyx.ir/#external",
      "https://a.b.rinovyx.ir/store",
      "https://api.rinovyx.ir/store",
      "https://www.rinovyx.ir/store",
      "https://user:pass@shop.rinovyx.ir/store",
      "javascript:alert(1)"
    ]) {
      const draft = createRinovyxMarketingDraft({ ...base, websiteUrl });
      expect(draft.destinationUrl).toBeNull();
      expect(draft.missingInformation).toContain("پیوند رسمی فروشگاه در RINOVYX");
      expect(draft.callToAction).toContain("لینک رسمی فروشگاه در RINOVYX");
    }
  });

  it("rejects zero, non-canonical and out-of-range prices and unsupported currency codes", () => {
    const zeroPrice = createRinovyxMarketingDraft({ ...base, priceMinorUnits: "0" });
    expect(zeroPrice.missingInformation).toContain("قیمت معتبر محصول");

    const leadingZeroPrice = createRinovyxMarketingDraft({ ...base, priceMinorUnits: "001250000" });
    expect(leadingZeroPrice.missingInformation).toContain("قیمت معتبر محصول");

    const outOfRangePrice = createRinovyxMarketingDraft({ ...base, priceMinorUnits: "1000000000000000" });
    expect(outOfRangePrice.missingInformation).toContain("قیمت معتبر محصول");

    const maximumSupportedPrice = createRinovyxMarketingDraft({ ...base, priceMinorUnits: "999999999999999" });
    expect(maximumSupportedPrice.missingInformation).not.toContain("قیمت معتبر محصول");

    for (const currencyCode of ["USD", "ریال"]) {
      const draft = createRinovyxMarketingDraft({ ...base, currencyCode });
      expect(draft.missingInformation).toContain("واحد پول فروشگاه");
    }
  });

  it("treats short descriptions and blank product names as incomplete", () => {
    const draft = createRinovyxMarketingDraft({ ...base, productName: "  ", productDescription: "کالا" });
    expect(draft.missingInformation).toContain("نام محصول");
    expect(draft.missingInformation).toContain("توضیحات کافی و دقیق محصول");
    expect(draft.readinessScore).toBeLessThan(100);
  });

  it("reports missing or invalid product information and lowers readiness to zero when all required fields are absent", () => {
    const draft = createRinovyxMarketingDraft({
      ...base, productName: "", productDescription: null, businessDescription: null,
      priceMinorUnits: "invalid", currencyCode: null, websiteUrl: null
    });
    expect(draft.missingInformation).toContain("توضیحات کافی و دقیق محصول");
    expect(draft.missingInformation).toContain("قیمت معتبر محصول");
    expect(draft.destinationUrl).toBeNull();
    expect(draft.readinessScore).toBe(0);
    expect(draft.recommendedActions.some(item => item.includes("تکمیل"))).toBe(true);
    expect(draft.variants.join(" ")).not.toContain("تخفیف ویژه");
  });

  it("keeps publishing and paid advertising outside the agent", () => {
    const draft = createRinovyxMarketingDraft(base);
    expect(draft.safetyNotes.join(" ")).toContain("انتشار");
    expect(draft.safetyNotes.join(" ")).toContain("اجازه صریح صاحب فروشگاه");
    expect(draft.safetyNotes.join(" ")).toContain("دعوت به بازدید فقط به ویترین رسمی RINOVYX");
    expect(draft.safetyNotes.join(" ")).not.toContain("CTA");
    expect(draft.safetyNotes.join(" ")).toContain("هزینه‌ای");
    expect(draft.campaignBrief.executionMode).toBe("manual_review_only");
  });

  it("suppresses sensitive claims embedded in product names and store names", () => {
    const namedClaim = createRinovyxMarketingDraft({
      ...base,
      productName: "کرم درمان قطعی"
    });
    expect(namedClaim.claimReviewReasons.join(" ")).toContain("پزشکی");
    expect(namedClaim.variants.join(" ")).not.toContain("درمان قطعی");
    expect(namedClaim.callToAction).not.toContain("درمان قطعی");
    expect(namedClaim.variants.join(" ")).toContain("این محصول");

    const storeClaim = createRinovyxMarketingDraft({
      ...base,
      storeName: "فروشگاه با ضمانت صددرصد"
    });
    expect(storeClaim.claimReviewReasons.join(" ")).toContain("تضمین");
    expect(storeClaim.variants.join(" ")).not.toContain("ضمانت صددرصد");
    expect(storeClaim.variants.join(" ")).toContain("فروشگاه «فروشگاه»");
  });

  it("screens seller categories and normalizes hidden separators and Persian percentage claims", () => {
    const categoryClaim = createRinovyxMarketingDraft({
      ...base,
      productCategory: "ضد‌دیابت"
    });
    expect(categoryClaim.claimReviewReasons.join(" ")).toContain("پزشکی");
    expect(categoryClaim.audienceHypotheses.join(" ")).not.toContain("ضد‌دیابت");

    const obfuscatedDescription = createRinovyxMarketingDraft({
      ...base,
      productDescription: "ضد‌دیابت با اثربخشی ۱۰۰٪ تضمینی برای مصرف روزانه."
    });
    expect(obfuscatedDescription.claimReviewReasons).toHaveLength(2);
    expect(obfuscatedDescription.variants.join(" ")).not.toContain("ضد‌دیابت");
    expect(obfuscatedDescription.variants.join(" ")).not.toContain("۱۰۰٪");
  });

  it("removes control characters from untrusted product text", () => {
    const draft = createRinovyxMarketingDraft({
      ...base, productName: "محصول\u0000 تست"
    });
    expect(draft.productName).toBe("محصول تست");
  });
});


describe("RINOVYX conversational brand voice", () => {

  it("keeps promotional copy plain without decorative product stickers", () => {
    const decor = createRinovyxMarketingDraft({
      ...base,
      productName: "تابلو عکس",
      productCategory: "دکور و خانه",
      productDescription: "تابلو عکس با طرح ثبت‌شده در مشخصات فروشگاه."
    });
    expect(decor.variants.map(variant => variant.split("\n\n")[0])).toEqual(expectedGreetings);
    expect(decor.variants[0]).toContain("تابلو عکس");
    expect(decor.variants.join(" ")).not.toMatch(/[🧴👗🍽️📚💍🖼️🧸✨]/u);
    const beauty = createRinovyxMarketingDraft(base);
    expect(beauty.variants[0]).toContain("کرم مرطوب‌کننده");
    expect(beauty.variants.join(" ")).not.toMatch(/[🧴👗🍽️📚💍🖼️🧸✨]/u);
  });

  it("always opens every generated promotional variant with the required greeting", () => {
    const draft = createRinovyxMarketingDraft(base);
    expect(draft.variants.map(variant => variant.split("\n\n")[0])).toEqual(expectedGreetings);
  });

  it("keeps the opening greeting even when sensitive claims are suppressed", () => {
    const draft = createRinovyxMarketingDraft({
      ...base,
      productDescription: "درمان قطعی و تضمینی برای مشکلات پوستی."
    });
    expect(draft.variants.map(variant => variant.split("\n\n")[0])).toEqual(expectedGreetings);
    expect(draft.variants.join(" ")).not.toMatch(/درمان قطعی|تضمینی/u);
  });
});
