import { describe, expect, it } from "vitest";
import { createRinovyxSalesReplySuggestion } from "../../src/core/rinovyx-sales-assistant.js";

const base = {
  storeName: "فروشگاه نمونه",
  productName: "کیف چرمی",
  productDescription: "کیف دستی چرمی با ابعاد متوسط و بند قابل تنظیم.",
  priceLabel: "125000 IRR",
  customerMessage: "سلام، درباره این محصول توضیح می‌خواستم.",
  tone: "friendly" as const
};

describe("RINOVYX local-first sales assistant", () => {
  it("creates a seller-reviewed draft using only supplied store and product facts", () => {
    const result = createRinovyxSalesReplySuggestion(base);
    expect(result.agent).toBe("RINOVYX Smart Marketing Agent");
    expect(result.version).toBe("0.2.0");
    expect(result.mode).toBe("local_rules_no_external_ai");
    expect(result.draftReply).toContain(base.productName);
    expect(result.draftReply).toContain(base.productDescription);
    expect(result.draftReply).toContain(base.priceLabel);
    expect(result.customerIntent).toBe("general");
    expect(result.sellerReviewRequired).toBe(true);
    expect(result.externalMessageSent).toBe(false);
  });

  it("detects price intent and flags missing verified price", () => {
    const result = createRinovyxSalesReplySuggestion({ ...base, customerMessage: "قیمت این کیف چنده؟", priceLabel: null });
    expect(result.customerIntent).toBe("price");
    expect(result.suggestedSellerAction).toContain("قیمت معتبر ثبت نشده");
    expect(result.draftReply).toContain("قیمت قطعی");
  });

  it("detects product detail intent", () => {
    const result = createRinovyxSalesReplySuggestion({ ...base, customerMessage: "جنس و ابعاد محصول چیست؟" });
    expect(result.customerIntent).toBe("product_details");
    expect(result.suggestedSellerAction).toContain("ویژگی‌های درج‌شده");
  });

  it.each([
    ["این محصول موجود دارید؟", "availability"],
    ["هزینه ارسال و زمان تحویل چقدر است؟", "shipping"],
    ["امکان پرداخت درگاه دارید؟", "payment"],
    ["شرایط تعویض و مرجوعی چیست؟", "returns"]
  ] as const)("detects intent for %s", (customerMessage, expectedIntent) => {
    const result = createRinovyxSalesReplySuggestion({ ...base, customerMessage });
    expect(result.customerIntent).toBe(expectedIntent);
    expect(result.suggestedSellerAction.length).toBeGreaterThan(10);
  });

  it("does not invent missing price or product details", () => {
    const result = createRinovyxSalesReplySuggestion({
      ...base, productDescription: null, priceLabel: null, customerMessage: null
    });
    expect(result.missingDetails).toContain("توضیحات دقیق محصول");
    expect(result.missingDetails).toContain("قیمت و واحد پول معتبر");
    expect(result.draftReply).not.toContain("تخفیف");
    expect(result.draftReply).toContain("قیمت نهایی");
    expect(result.customerIntent).toBe("none");
  });

  it("normalizes control characters and bounds untrusted text", () => {
    const result = createRinovyxSalesReplySuggestion({
      ...base, productName: "کیف\u0000 چرمی", customerMessage: "سلام\u0007 لطفاً راهنمایی کنید"
    });
    expect(result.draftReply).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/u);
    expect(result.draftReply).toContain("کیف چرمی");
  });

  it("does not claim that a customer message was sent", () => {
    const result = createRinovyxSalesReplySuggestion(base);
    expect(result.externalMessageSent).toBe(false);
    expect(result.safetyNotes.join(" ")).toContain("ارسال نشده");
  });
});
