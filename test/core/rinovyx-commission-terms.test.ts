import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  RINOVYX_COMMISSION_POLICY_V3_TERMS,
  RINOVYX_COMMISSION_POLICY_V3_TERMS_DIGEST,
  RINOVYX_COMMISSION_POLICY_V3_VERSION,
  RINOVYX_COMMISSION_POLICY_V4_TERMS,
  RINOVYX_COMMISSION_POLICY_V4_TERMS_DIGEST,
  RINOVYX_COMMISSION_POLICY_V4_VERSION,
  RINOVYX_COMMISSION_POLICY_V6_TERMS,
  RINOVYX_COMMISSION_POLICY_V6_TERMS_DIGEST,
  RINOVYX_COMMISSION_POLICY_V6_VERSION,
  RINOVYX_COMMISSION_POLICY_V7_TERMS,
  RINOVYX_COMMISSION_POLICY_V7_TERMS_DIGEST,
  RINOVYX_COMMISSION_POLICY_V7_VERSION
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

describe("RINOVYX V1 eight-category buyer deposit policy", () => {
  it("binds the published seller-facing terms to the exact SHA-256 digest", () => {
    expect(RINOVYX_COMMISSION_POLICY_V6_VERSION).toBe("rinovyx-flat-7-percent-eight-categories-v1");
    expect(RINOVYX_COMMISSION_POLICY_V6_TERMS_DIGEST).toBe(
      createHash("sha256").update(RINOVYX_COMMISSION_POLICY_V6_TERMS, "utf8").digest("hex")
    );
    expect(RINOVYX_COMMISSION_POLICY_V6_TERMS_DIGEST).toBe(
      "5c6746121268a226fb34890be0fdf511fc96f367b9b184abb049c976f084b299"
    );
  });

  it("documents all eight categories at one rate and the refundable deposit offset", () => {
    expect(RINOVYX_COMMISSION_POLICY_V6_TERMS).toContain("دقیقاً ۷٪");
    expect(RINOVYX_COMMISSION_POLICY_V6_TERMS).toContain("کل همین بیعانه به‌عنوان تسویه کمیسیون ۷٪");
    expect(RINOVYX_COMMISSION_POLICY_V6_TERMS).toContain("بیعانه بدهی قابل‌استرداد RINOVYX به خریدار");
    expect(RINOVYX_COMMISSION_POLICY_V6_TERMS).toContain("خریدار باقی ۹۳٪ مبلغ کالا را مستقیماً با فروشنده تسویه می‌کند");
    expect(RINOVYX_COMMISSION_POLICY_V6_TERMS).toContain("فروشنده به‌تنهایی نمی‌تواند تحویل موفق را تأیید کند");
    expect(RINOVYX_COMMISSION_POLICY_V6_TERMS).toContain("۲ ساعت فرصت دارد دریافت کالا را تأیید کند یا اعتراض خود را ثبت کند");
    expect(RINOVYX_COMMISSION_POLICY_V6_TERMS).toContain("هیچ حق قانونی انصراف، مرجوعی، ضمانت یا حمایت مصرف‌کننده را حذف یا محدود نمی‌کند");
    for (const label of [
      "پوشاک، کیف و کفش", "زیورآلات و اکسسوری", "خانه، آشپزخانه و دکوراسیون",
      "صنایع‌دستی و محصولات هنری", "زیبایی و مراقبت شخصی", "خوراکی و محصولات غذایی",
      "کودک، اسباب‌بازی و سرگرمی", "کتاب، نوشت‌افزار و لوازم تحریر"
    ]) expect(RINOVYX_COMMISSION_POLICY_V6_TERMS).toContain(label);
  });
});


describe("RINOVYX V1 immediate buyer-deposit revenue policy", () => {
  it("binds the current seller-facing terms to their exact SHA-256 digest", () => {
    expect(RINOVYX_COMMISSION_POLICY_V7_VERSION).toBe("rinovyx-buyer-deposit-immediate-revenue-v1");
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS_DIGEST).toBe(
      createHash("sha256").update(RINOVYX_COMMISSION_POLICY_V7_TERMS, "utf8").digest("hex")
    );
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS_DIGEST).toBe(
      "322047a9aa94a331719a53303f8d4526500df899ddbb7e8d69c65a81cefdfdcc"
    );
  });

  it("states immediate RINOVYX revenue and seller-confirmed return refund in plain terms", () => {
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).toContain("این مبلغ همان موقع درآمد RINOVYX است");
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).toContain("بیعانه ۷٪ کمیسیون فروشنده نیست");
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).toContain("۹۳٪ باقی‌مانده مبلغ کالا مستقیماً بین خریدار و فروشنده پرداخت می‌شود");
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).toContain("خریدار و فروشنده خودشان درباره کالا، قیمت، روش و زمان تحویل");
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).toContain("فروشنده دریافت کالای مرجوعی را تأیید کند");
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).toContain("به‌صورت دستی و ثبت‌شده انجام می‌شود");
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).not.toContain("۲ ساعت");
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).not.toContain("۷۲ ساعت");
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).not.toContain("تسویه کمیسیون ۷٪");
  });
});
