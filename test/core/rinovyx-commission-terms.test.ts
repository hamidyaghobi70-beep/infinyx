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
  RINOVYX_COMMISSION_POLICY_V7_VERSION,
  RINOVYX_COMMISSION_POLICY_V8_TERMS,
  RINOVYX_COMMISSION_POLICY_V8_TERMS_DIGEST,
  RINOVYX_COMMISSION_POLICY_V8_VERSION,
  RINOVYX_COMMISSION_POLICY_V9_TERMS,
  RINOVYX_COMMISSION_POLICY_V9_TERMS_DIGEST,
  RINOVYX_COMMISSION_POLICY_V9_VERSION,
  RINOVYX_COMMISSION_POLICY_V10_TERMS,
  RINOVYX_COMMISSION_POLICY_V10_TERMS_DIGEST,
  RINOVYX_COMMISSION_POLICY_V10_VERSION,
  RINOVYX_COMMISSION_POLICY_V11_TERMS,
  RINOVYX_COMMISSION_POLICY_V11_TERMS_DIGEST,
  RINOVYX_COMMISSION_POLICY_V11_VERSION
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


describe("RINOVYX V1 current seller terms v2", () => {
  it("binds the current seller terms to their immutable SHA-256 fingerprint", () => {
    expect(RINOVYX_COMMISSION_POLICY_V7_VERSION).toBe("rinovyx-flat-7-percent-eight-categories-v2");
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS_DIGEST).toBe(
      createHash("sha256").update(RINOVYX_COMMISSION_POLICY_V7_TERMS, "utf8").digest("hex")
    );
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS_DIGEST).toBe(
      "49148a8e56977db9cfc4bfee7cb0b96b67281e5eae912160e14ec08e3f823a27"
    );
  });

  it("contains only Rina in V1 and records the 72-hour, deposit-gated delivery rules", () => {
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).toContain("فقط دستیار بازاریابی رینا");
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).toContain("به نسخه دوم موکول شده‌اند");
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).toContain("حداکثر ۷۲ ساعت");
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).toContain("تحویل بسته به شرکت حمل‌ونقل یا ایجاد کد رهگیری به‌تنهایی تحویل به خریدار محسوب نمی‌شود");
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).toContain("تأیید هر دو طرف در همان سفارش معتبر است");
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).toContain("مهلت ۲ ساعته خریدار");
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).toContain("دقیقاً ۷٪");
    expect(RINOVYX_COMMISSION_POLICY_V7_TERMS).toContain("خوراکی و محصولات غذایی");
  });
});


describe("RINOVYX historical universal 7% policy v3", () => {
  it("binds the universal seller terms to their exact SHA-256 fingerprint", () => {
    expect(RINOVYX_COMMISSION_POLICY_V8_VERSION).toBe("rinovyx-flat-7-percent-universal-categories-v3");
    expect(RINOVYX_COMMISSION_POLICY_V8_TERMS_DIGEST).toBe(createHash("sha256").update(RINOVYX_COMMISSION_POLICY_V8_TERMS, "utf8").digest("hex"));
    expect(RINOVYX_COMMISSION_POLICY_V8_TERMS_DIGEST).toBe("a6b3e79572299da0a16fb16c7629872f59197c12a729f1d693d3e3fb49c9ecd3");
  });
  it("applies exactly 7% to every future category with no category exception", () => {
    expect(RINOVYX_COMMISSION_POLICY_V8_TERMS).toContain("هر دسته‌بندی‌ای که در آینده به RINOVYX افزوده شود");
    expect(RINOVYX_COMMISSION_POLICY_V8_TERMS).toContain("افزودن دسته‌بندی یا زیردسته جدید هرگز نرخ را تغییر نمی‌دهد");
    expect(RINOVYX_COMMISSION_POLICY_V8_TERMS).toContain("هیچ استثنا یا نرخ متفاوتی مجاز نیست");
  });
});


describe("RINOVYX current immediate platform revenue policy v4", () => {
  it("binds the current seller terms to the published SHA-256 digest and policy version", () => {
    expect(RINOVYX_COMMISSION_POLICY_V9_VERSION).toBe("rinovyx-flat-7-percent-universal-categories-v4");
    expect(RINOVYX_COMMISSION_POLICY_V9_TERMS_DIGEST).toBe(
      createHash("sha256").update(RINOVYX_COMMISSION_POLICY_V9_TERMS, "utf8").digest("hex")
    );
    expect(RINOVYX_COMMISSION_POLICY_V9_TERMS_DIGEST).toBe(
      "94bdc8d191b3180ef88c6807a3cd5350c07e3838dc97a9aeff7fb1cc33460a53"
    );
  });

  it("recognizes the 7% as platform revenue immediately on verified receipt", () => {
    expect(RINOVYX_COMMISSION_POLICY_V9_TERMS).toContain("کل مبلغ ۷٪ فوراً درآمد RINOVYX محسوب می‌شود");
    expect(RINOVYX_COMMISSION_POLICY_V9_TERMS).toContain("رویداد تغییرناپذیر deposit_verified");
    expect(RINOVYX_COMMISSION_POLICY_V9_TERMS).toContain("شناسایی درآمد به پذیرش سفارش توسط فروشنده، تحویل کالا، تأیید خریدار یا پایان مهلت دو ساعته وابسته نیست");
    expect(RINOVYX_COMMISSION_POLICY_V9_TERMS).toContain("فروشنده ۹۳٪ باقیمانده مبلغ کالا را مستقیماً از خریدار دریافت می‌کند");
    expect(RINOVYX_COMMISSION_POLICY_V9_TERMS).toContain("هیچ نرخ استثنا یا کمیسیون دوم از فروشنده وجود ندارد");
  });

  it("keeps delivery, objections, seller autonomy and legal remedies outside revenue timing", () => {
    expect(RINOVYX_COMMISSION_POLICY_V9_TERMS).toContain("هیچ‌یک درآمد ۷٪ را ایجاد، آزاد، معلق یا به تعویق نمی‌اندازد");
    expect(RINOVYX_COMMISSION_POLICY_V9_TERMS).toContain("هزینه ارسال");
    expect(RINOVYX_COMMISSION_POLICY_V9_TERMS).toContain("revenue reversal تغییرناپذیر و مرتبط با journal اصلی");
    expect(RINOVYX_COMMISSION_POLICY_V9_TERMS).toContain("حقوق قانونی خریدار");
  });
});


describe("RINOVYX current seller autonomy policy v5", () => {
  it("binds the current policy to its immutable SHA-256 digest and version", () => {
    expect(RINOVYX_COMMISSION_POLICY_V10_VERSION).toBe("rinovyx-flat-7-percent-universal-categories-v5");
    expect(RINOVYX_COMMISSION_POLICY_V10_TERMS_DIGEST).toBe(
      createHash("sha256").update(RINOVYX_COMMISSION_POLICY_V10_TERMS, "utf8").digest("hex")
    );
    expect(RINOVYX_COMMISSION_POLICY_V10_TERMS_DIGEST).toBe("9938d49e76f5c958537db468045ecbef243aa25af142b972f39cc76e94e1494f");
  });

  it("leaves delivery terms and costs to direct seller-buyer agreement without a platform deadline", () => {
    expect(RINOVYX_COMMISSION_POLICY_V10_TERMS).toContain("صرفاً با توافق مستقیم فروشنده و خریدار تعیین می‌شود");
    expect(RINOVYX_COMMISSION_POLICY_V10_TERMS).toContain("رینوویکس برای تحویل کالا مهلت ثابت تعیین یا مدیریت نمی‌کند");
    expect(RINOVYX_COMMISSION_POLICY_V10_TERMS).not.toContain("۷۲ ساعت");
    expect(RINOVYX_COMMISSION_POLICY_V10_TERMS).toContain("خریدار دو ساعت برای تأیید دریافت یا ثبت اعتراض فرصت دارد");
    expect(RINOVYX_COMMISSION_POLICY_V10_TERMS).toContain("کل مبلغ ۷٪ فوراً درآمد RINOVYX محسوب می‌شود");
  });
});


describe("RINOVYX current RINOVYX fee policy v6", () => {
  it("binds the exact seller-facing fee wording to its SHA-256 fingerprint", () => {
    expect(RINOVYX_COMMISSION_POLICY_V11_VERSION).toBe("rinovyx-flat-7-percent-eight-approved-categories-v7");
    expect(RINOVYX_COMMISSION_POLICY_V11_TERMS_DIGEST).toBe(
      createHash("sha256").update(RINOVYX_COMMISSION_POLICY_V11_TERMS, "utf8").digest("hex")
    );
    expect(RINOVYX_COMMISSION_POLICY_V11_TERMS_DIGEST).toBe("3c63df45725ebf01f55f609cc99c80d4478454533fc9de189a5cbbdce5e42273");
  });

  it("limits V1 to RINA and the eight approved categories without promising future category rates", () => {
    expect(RINOVYX_COMMISSION_POLICY_V11_TERMS).toContain("دستیار بازاریابی هوش مصنوعی «رینا»");
    expect(RINOVYX_COMMISSION_POLICY_V11_TERMS).toContain("دستیارهای مستقل خریدار و فروشنده در دامنه نسخه اول ارائه نمی‌شوند");
    expect(RINOVYX_COMMISSION_POLICY_V11_TERMS).toContain("فقط هشت دسته‌بندی مصوب و فعال V1");
    expect(RINOVYX_COMMISSION_POLICY_V11_TERMS).toContain("هر دسته یا زیردسته جدید فقط پس از تصویب سیاست نسخه‌دار جدید");
    expect(RINOVYX_COMMISSION_POLICY_V11_TERMS).not.toContain("همه دسته‌بندی‌های فعلی و آینده");
  });

  it("uses the clear RINOVYX fee term without changing the approved money flow", () => {
    expect(RINOVYX_COMMISSION_POLICY_V11_TERMS).toContain("عنوانی که در صفحه خرید، رسید و توضیحات قابل مشاهده خریدار نمایش داده می‌شود باید دقیقاً «کارمزد رینوویکس» باشد");
    expect(RINOVYX_COMMISSION_POLICY_V11_TERMS).toContain("دقیقاً ۷٪");
    expect(RINOVYX_COMMISSION_POLICY_V11_TERMS).toContain("کل مبلغ ۷٪ فوراً درآمد RINOVYX محسوب می‌شود");
    expect(RINOVYX_COMMISSION_POLICY_V11_TERMS).toContain("فروشنده ۹۳٪ باقیمانده مبلغ کالا را مستقیماً از خریدار دریافت می‌کند");
    expect(RINOVYX_COMMISSION_POLICY_V11_TERMS).toContain("فروشنده برای همان سفارش ۷٪ دوم نمی‌پردازد");
    expect(RINOVYX_COMMISSION_POLICY_V11_TERMS).toContain("حقوق قانونی خریدار");
  });
});
