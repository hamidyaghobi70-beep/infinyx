import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  RINOVYX_COMMISSION_POLICY_V3_TERMS,
  RINOVYX_COMMISSION_POLICY_V3_TERMS_DIGEST,
  RINOVYX_COMMISSION_POLICY_V3_VERSION,
  RINOVYX_COMMISSION_POLICY_V4_TERMS,
  RINOVYX_COMMISSION_POLICY_V4_TERMS_DIGEST,
  RINOVYX_COMMISSION_POLICY_V4_VERSION
} from "../../src/core/rinovyx-commission-terms.js";

describe("RINOVYX direct-settlement V1 commission policy", () => {
  it("binds the exact seller-facing text to its SHA-256 fingerprint", () => {
    expect(RINOVYX_COMMISSION_POLICY_V3_VERSION).toBe("pilot-2026-12-v3");
    expect(RINOVYX_COMMISSION_POLICY_V3_TERMS_DIGEST).toBe(
      createHash("sha256").update(RINOVYX_COMMISSION_POLICY_V3_TERMS, "utf8").digest("hex")
    );
    expect(RINOVYX_COMMISSION_POLICY_V3_TERMS_DIGEST).toBe(
      "bd926cf6d6ad09183b37d96dc00a7766743aef22561abc62127fbfc90b9672c0"
    );
  });

  it("states direct buyer-to-seller payment and excludes platform custody", () => {
    expect(RINOVYX_COMMISSION_POLICY_V3_TERMS).toContain("خریدار مبلغ کالا را مستقیماً به فروشنده و خارج از RINOVYX می‌پردازد");
    expect(RINOVYX_COMMISSION_POLICY_V3_TERMS).toContain("RINOVYX دریافت‌کننده، پردازشگر، واسطه، امین یا نگهدارنده وجه خرید نیست");
    expect(RINOVYX_COMMISSION_POLICY_V3_TERMS).toContain("اظهار فروشنده برای حسابداری کمیسیون است");
    expect(RINOVYX_COMMISSION_POLICY_V3_TERMS).toContain("هیچ تعلیق خودکاری در نسخه اول مجاز نیست");
  });

  it("preserves the reviewed category rates and gross-before-discount basis", () => {
    expect(RINOVYX_COMMISSION_POLICY_V3_TERMS).toContain("قیمت ناخالص کالا پیش از تخفیف");
    for (const rate of ["۱۱٫۹٪", "۱۰٫۹٪", "۸٫۹٪", "۸٫۵٪", "۷٫۵٪", "۷٪", "۵٫۹٪", "۶٫۵٪"]) {
      expect(RINOVYX_COMMISSION_POLICY_V3_TERMS).toContain(rate);
    }
  });
});

describe("RINOVYX V1 flat 7% deposit commission policy", () => {
  it("binds the exact flat-rate seller terms to their SHA-256 fingerprint", () => {
    expect(RINOVYX_COMMISSION_POLICY_V4_VERSION).toBe("rinovyx-flat-7-percent-v1");
    expect(RINOVYX_COMMISSION_POLICY_V4_TERMS_DIGEST).toBe(
      createHash("sha256").update(RINOVYX_COMMISSION_POLICY_V4_TERMS, "utf8").digest("hex")
    );
    expect(RINOVYX_COMMISSION_POLICY_V4_TERMS_DIGEST).toBe(
      "d3721f1a85762b9dff8a14e7991d0f5d36b12b6a3b32710e6a9ea8584e297634"
    );
  });

  it("sets one 7% rate for every seller and product category", () => {
    expect(RINOVYX_COMMISSION_POLICY_V4_TERMS).toContain("تمام فروشندگان، تمام کالاها و تمام دسته‌بندی‌ها دقیقاً ۷٪");
    expect(RINOVYX_COMMISSION_POLICY_V4_TERMS).toContain("هزینه ارسال و مالیات جداگانه جزو مبلغ مبنا نیستند");
    expect(RINOVYX_COMMISSION_POLICY_V4_TERMS).toContain("کل همان بیعانه به‌عنوان تسویه کمیسیون ۷٪");
    expect(RINOVYX_COMMISSION_POLICY_V4_TERMS).toContain("کل بیعانه به خریدار بازگردانده می‌شود");
  });
});
