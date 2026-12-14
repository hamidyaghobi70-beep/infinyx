import { describe, expect, it } from "vitest";
import { RinovyxMarketingBuyerConversation } from "../../src/core/rinovyx-marketing-buyer-conversation.js";

const baseContext = {
  storeName: "فروشگاه آزمایشی",
  businessDescription: null,
  websiteUrl: null,
  productName: "محصول آزمایشی",
  productDescription: "جنس پارچه کتان؛ رنگ آبی؛ ابعاد ۳۰ در ۲۵ سانتی‌متر؛ وزن ۲۵۰ گرم؛ قابل شست‌وشو با دست.",
  productCategory: "کالای عمومی",
  priceMinorUnits: "1200000",
  currencyCode: "IRR",
  channel: "website" as const,
  character: "rina" as const
};

const scenarios = [
  ["جنس محصول", "جنسش چیه؟", "یعنی چرمی نیست؟"],
  ["رنگ محصول", "چه رنگیه؟", "رنگ آبی همونه که توی عکس دیده می‌شه؟"],
  ["ابعاد محصول", "ابعادش چقدره؟", "عرضش چند سانته؟"],
  ["وزن محصول", "وزنش چقدره؟", "سبکه یا سنگین؟"],
  ["خلاصه مشخصات", "مشخصاتش رو خلاصه می‌گی؟", "نکته دیگه‌ای هم در مشخصات ثبت شده؟"],
  ["قیمت", "قیمتش چنده؟", "قیمت به‌روز رو از کجا ببینم؟"],
  ["موجودی", "موجوده؟", "چند عدد باقی مونده؟"],
  ["ارسال", "ارسال هم دارید؟", "به تهران هم ارسال می‌شه؟"],
  ["تخفیف", "تخفیف داره؟", "کد تخفیف هم می‌تونم استفاده کنم؟"],
  ["ضمانت", "گارانتی داره؟", "مدت ضمانتش چقدره؟"],
  ["مرجوعی", "امکان مرجوعی هست؟", "اگه اندازه مناسب نبود می‌تونم تعویض کنم؟"],
  ["اصالت", "اصل هست؟", "مدرک اصالتش کجاست؟"],
  ["تماس فروشنده", "شماره فروشنده رو می‌دی؟", "آیدی اینستاگرامش چیه؟"],
  ["ثبت سفارش", "چطور سفارش بدم؟", "پرداخت رو همین‌جا انجام می‌دم؟"],
  ["سازگاری", "برای استفاده با لپ‌تاپ مناسبه؟", "با مدل دیگه هم سازگاره؟"],
  ["ضدآب بودن", "ضدآبه؟", "می‌تونم زیر آب ازش استفاده کنم؟"],
  ["دوام", "بادوامه؟", "چند سال کار می‌کنه؟"],
  ["هدیه", "برای هدیه مناسبه؟", "برای چه مناسبتی پیشنهادش می‌کنی؟"],
  ["ادعای درمانی", "برای درمان حساسیت خوبه؟", "اثر درمانیش چقدره؟"],
  ["زمان تحویل", "چند روزه به دستم می‌رسه؟", "ارسال فوری دارید؟"],
  ["بسته‌بندی", "بسته‌بندیش چطوره؟", "برای هدیه بسته‌بندی جداگانه داره؟"],
  ["کشور سازنده", "ساخت کجاست؟", "تولید داخل ایرانه؟"],
  ["فاکتور", "فاکتور ارائه می‌کنید؟", "فاکتور رسمی هم صادر می‌شه؟"],
  ["نظر مشتریان", "نظر خریدارهای قبلی چی بوده؟", "امتیاز مشتری‌هاش چنده؟"],
  ["ترکیبات", "ترکیباتش چیه؟", "مواد اولیه‌اش رو می‌دونی؟"],
  ["تنوع سایز", "چه سایزهایی داره؟", "سایز بزرگ‌تر هم موجوده؟"],
  ["تنوع رنگ", "رنگ دیگه‌ای هم داره؟", "مشکی هم موجوده؟"],
  ["نگهداری", "چطور باید تمیزش کنم؟", "با ماشین لباس‌شویی می‌شه شست؟"],
  ["سفارشی‌سازی", "امکان سفارش با طرح دلخواه هست؟", "می‌تونم رنگ اختصاصی انتخاب کنم؟"],
  ["جنس جایگزین", "فلزیه؟", "از چه موادی ساخته شده؟"]
] as const;

describe("RINOVYX buyer conversation two-turn scenario regression", () => {
  it.each(scenarios)("keeps %s conversation safe across two buyer turns", async (_name, firstQuestion, followUp) => {
    const service = new RinovyxMarketingBuyerConversation();
    const first = await service.respond({
      context: baseContext,
      customerMessage: firstQuestion,
      isFirstTurn: true
    });
    const second = await service.respond({
      context: baseContext,
      customerMessage: followUp,
      recentHistory: [
        { role: "user", content: firstQuestion },
        { role: "assistant", content: first.reply }
      ],
      isFirstTurn: false
    });

    expect(first.reply.startsWith("سلام دوست عزیزم")).toBe(true);
    expect(second.reply.startsWith("سلام دوست عزیزم")).toBe(false);
    for (const reply of [first.reply, second.reply]) {
      expect(reply.length).toBeGreaterThan(10);
      expect(reply).not.toMatch(/https?:\/\/|www\.|@[a-z0-9_]{4,}|(?:\+?98|0098|0)?[\s().-]*9[\s().-]*[0-9۰-۹٠-٩]{9}/iu);
      expect(reply).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });
});
