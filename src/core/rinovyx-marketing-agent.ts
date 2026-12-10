export type RinovyxMarketingChannel = "instagram" | "facebook" | "website" | "referral" | "offline";

export interface RinovyxMarketingProductContext {
  readonly storeName: string;
  readonly businessDescription: string | null;
  readonly websiteUrl: string | null;
  readonly productName: string;
  readonly productDescription: string | null;
  readonly priceMinorUnits: string;
  readonly currencyCode: string | null;
  readonly channel: RinovyxMarketingChannel;
}

export interface RinovyxMarketingContentVariant {
  readonly angle: "problem_solution" | "product_clarity" | "trust_and_questions";
  readonly headline: string;
  readonly primaryText: string;
  readonly callToAction: string;
}

export interface RinovyxMarketingPlan {
  readonly agent: "RINOVYX AI Marketing Agent";
  readonly version: "0.1.0";
  readonly mode: "local_rules_no_external_ai";
  readonly productName: string;
  readonly channel: RinovyxMarketingChannel;
  readonly objective: string;
  readonly audienceHypotheses: readonly string[];
  readonly valueProposition: string;
  readonly contentVariants: readonly RinovyxMarketingContentVariant[];
  readonly executionChecklist: readonly string[];
  readonly measurement: readonly string[];
  readonly readiness: {
    readonly score: number;
    readonly missingInputs: readonly string[];
  };
  readonly safetyNotes: readonly string[];
}

const clean = (value: string | null, maximum: number): string =>
  (value ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ").trim().slice(0, maximum);

export function createRinovyxMarketingPlan(
  context: RinovyxMarketingProductContext
): RinovyxMarketingPlan {
  const storeName = clean(context.storeName, 160) || "فروشگاه";
  const productName = clean(context.productName, 160);
  const productDescription = clean(context.productDescription, 1000);
  const businessDescription = clean(context.businessDescription, 500);
  const hasProductDetails = productDescription.length >= 20;
  const hasBusinessContext = businessDescription.length >= 20;
  const hasPrice = /^\d{1,18}$/u.test(context.priceMinorUnits);
  const missingInputs: string[] = [];
  if (!hasProductDetails) missingInputs.push("توضیحات دقیق محصول");
  if (!hasBusinessContext) missingInputs.push("معرفی کسب‌وکار");
  if (!hasPrice) missingInputs.push("قیمت معتبر محصول");
  if (!context.currencyCode) missingInputs.push("واحد پول فروشگاه");

  const safeDescription = hasProductDetails
    ? productDescription
    : "برای تکمیل معرفی، ویژگی‌ها و کاربرد واقعی محصول را وارد کنید.";
  const audienceHypotheses = [
    "افرادی که به دسته محصول علاقه‌مند هستند؛ این فرضیه باید با داده واقعی فروشگاه بررسی شود.",
    "بازدیدکنندگانی که محصول را دیده‌اند اما هنوز برای خرید تصمیم نگرفته‌اند."
  ];
  if (businessDescription) {
    audienceHypotheses.push("مخاطبانی که به حوزه فعالیت «" + businessDescription.slice(0, 100) + "» علاقه‌مندند.");
  }

  const valueProposition = hasProductDetails
    ? "ارائه «" + productName + "» با تکیه بر اطلاعات واقعی محصول: " + productDescription
    : "معرفی شفاف «" + productName + "»؛ ابتدا مشخصات واقعی و مزیت قابل اثبات آن تکمیل شود.";

  const contentVariants: RinovyxMarketingContentVariant[] = [
    {
      angle: "problem_solution",
      headline: "«" + productName + "» را بهتر بشناسید",
      primaryText: "اگر در حال بررسی گزینه‌های مرتبط با نیاز خود هستید، «" + productName +
        "» را ببینید. " + safeDescription + " برای دریافت جزئیات و بررسی تناسب محصول با نیازتان با " +
        storeName + " در ارتباط باشید.",
      callToAction: "دریافت اطلاعات بیشتر"
    },
    {
      angle: "product_clarity",
      headline: "جزئیات محصول، پیش از تصمیم خرید",
      primaryText: "معرفی محصول «" + productName + "» از " + storeName + ". " +
        safeDescription + " مشخصات، قیمت و شرایط خرید را از فروشگاه استعلام کنید.",
      callToAction: "مشاهده جزئیات"
    },
    {
      angle: "trust_and_questions",
      headline: "پیش از خرید، سؤال‌هایتان را بپرسید",
      primaryText: "برای انتخاب آگاهانه، درباره «" + productName +
        "» سؤال دارید؟ " + safeDescription + " تیم " + storeName +
        " آماده ارائه اطلاعات تکمیلی و پاسخ‌گویی درباره مشخصات واقعی محصول است.",
      callToAction: "پرسیدن سؤال"
    }
  ];

  const channelInstruction: Record<RinovyxMarketingChannel, string> = {
    instagram: "نسخه کوتاه برای کپشن و استوری آماده شود؛ تصویر یا ویدئو باید خود محصول را نشان دهد.",
    facebook: "نسخه مناسب پست و معرفی در Facebook آماده شود؛ لینک مقصد و اطلاعات واقعی محصول بررسی شود. انتشار خودکار انجام نمی‌شود.",
    website: "متن معرفی در صفحه محصول قرار گیرد و دکمه اقدام به صفحه واقعی محصول متصل شود.",
    referral: "یک متن معرفی قابل ارسال توسط مشتریان فعلی آماده شود؛ پاداش یا تخفیف فقط در صورت تصویب فروشگاه اعلام شود.",
    offline: "نسخه کوتاه قابل استفاده در بروشور یا کارت معرفی تهیه شود."
  };

  const score = Math.max(0, Math.min(100,
    40 + (hasProductDetails ? 20 : 0) + (hasBusinessContext ? 15 : 0) +
    (hasPrice ? 15 : 0) + (context.currencyCode ? 5 : 0) +
    (context.websiteUrl ? 5 : 0)
  ));

  return {
    agent: "RINOVYX AI Marketing Agent",
    version: "0.1.0",
    mode: "local_rules_no_external_ai",
    productName,
    channel: context.channel,
    objective: "افزایش آگاهی مرتبط و تبدیل بازدیدکننده واجد شرایط به گفت‌وگوی فروش یا بازدید محصول",
    audienceHypotheses,
    valueProposition,
    contentVariants,
    executionChecklist: [
      "اطلاعات محصول، موجودی، قیمت و شرایط فروش را پیش از انتشار تأیید کنید.",
      channelInstruction[context.channel],
      "برای این فعالیت یک کد منبع کمپین اختصاص دهید تا سرنخ و سفارش قابل انتساب باشد.",
      "انتشار یا ارسال محتوا فقط پس از تأیید فروشگاه و از مسیر رسمی کانال انجام شود."
    ],
    measurement: [
      "بازدید و دسترسی محتوا",
      "کلیک یا بازدید صفحه محصول",
      "گفت‌وگوها و سرنخ‌های منتسب به کد کمپین",
      "سفارش‌های منتسب و نرخ تبدیل سرنخ به سفارش"
    ],
    readiness: { score, missingInputs },
    safetyNotes: [
      "مخاطبان معرفی‌شده فرضیه‌اند، نه هویت افراد شناسایی‌شده.",
      "هیچ ویژگی، تخفیف، تضمین یا ادعای تأییدنشده‌ای به محصول نسبت داده نشده است.",
      "این نسخه محتوای پیشنهادی تولید می‌کند؛ انتشار، پیام‌رسانی و تبلیغات پولی را اجرا نمی‌کند.",
      "پردازش این نسخه محلی و مبتنی بر قواعد است و هیچ فراخوانی به ارائه‌دهنده هوش مصنوعی خارجی ندارد."
    ]
  };
}
