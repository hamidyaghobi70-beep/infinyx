export type RinovyxMarketingChannel = "instagram" | "website" | "referral" | "offline";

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

export interface RinovyxMarketingDraft {
  readonly agent: "RINOVYX Smart Marketing Agent";
  readonly version: "0.3.0";
  readonly mode: "local_rules_no_external_ai";
  readonly productName: string;
  readonly channel: RinovyxMarketingChannel;
  readonly caption: string;
  readonly variants: readonly [string, string, string];
  readonly callToAction: string;
  readonly destinationUrl: string | null;
  readonly missingInformation: readonly string[];
  /** Heuristic suggestions only; these are not measured customer segments. */
  readonly audienceHypotheses: readonly string[];
  /** Channel-specific execution guidance; no publishing is performed. */
  readonly contentStrategy: string;
  readonly readinessScore: number;
  readonly recommendedActions: readonly string[];
  readonly safetyNotes: readonly string[];
}

const clean = (value: string | null, maximum: number): string =>
  (value ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ").replace(/\s+/gu, " ").trim().slice(0, maximum);

/** Marketing links must stay on RINOVYX-owned storefronts; seller-controlled destinations bypass mediation. */
function safeDestination(value: string | null): string | null {
  const candidate = clean(value, 2048);
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    const hostname = parsed.hostname.toLowerCase();
    const isRinovyxHost = hostname === "rinovyx.ir" || hostname.endsWith(".rinovyx.ir");
    if (parsed.protocol !== "https:" || !isRinovyxHost || parsed.username || parsed.password || parsed.port) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function buildCallToAction(destinationUrl: string | null): string {
  if (destinationUrl) return "برای مشاهده محصول و ثبت درخواست خرید از مسیر رسمی RINOVYX بازدید کنید: " + destinationUrl;
  return "برای مشاهده محصول و ثبت درخواست خرید از پیوند رسمی فروشگاه در RINOVYX استفاده کنید.";
}

const CHANNEL_STRATEGY: Record<RinovyxMarketingChannel, string> = {
  instagram: "اینستاگرام: محتوا را کوتاه و قابل اسکن نگه دارید؛ تصویر باید خود محصول را نشان دهد و متن به ویترین رسمی RINOVYX هدایت کند.",
  website: "اطلاعات واقعی، مشخصات و شرایط خرید را در صفحه محصول منظم کنید؛ متن تبلیغاتی جایگزین اطلاعات فنی محصول نیست.",
  referral: "متن معرفی را ساده و قابل بازنشر بنویسید؛ مسیر ارجاع باید از پیوند رسمی و قابل رهگیری RINOVYX عبور کند.",
  offline: "از متن کوتاه و کد QR یا نشانی رسمی ویترین استفاده کنید؛ اطلاعات تماس مستقیم فروشنده را در محتوای عمومی قرار ندهید."
};

export function createRinovyxMarketingDraft(
  context: RinovyxMarketingProductContext
): RinovyxMarketingDraft {
  const storeName = clean(context.storeName, 160) || "فروشگاه";
  const productName = clean(context.productName, 160) || "محصول";
  const productDescription = clean(context.productDescription, 1000);
  const businessDescription = clean(context.businessDescription, 500);
  const destinationUrl = safeDestination(context.websiteUrl);
  const hasValidPrice = /^\d{1,18}$/u.test(context.priceMinorUnits);
  const hasCurrency = Boolean(clean(context.currencyCode, 12));
  const missingInformation: string[] = [];
  if (!productDescription) missingInformation.push("توضیحات محصول");
  if (!businessDescription) missingInformation.push("معرفی کسب‌وکار");
  if (!hasValidPrice) missingInformation.push("قیمت معتبر محصول");
  if (!hasCurrency) missingInformation.push("واحد پول فروشگاه");
  if (!destinationUrl) missingInformation.push("پیوند رسمی فروشگاه در RINOVYX");

  const detail = productDescription || "برای این محصول هنوز توضیحات کافی ثبت نشده است؛ پیش از انتشار، مشخصات دقیق آن را تکمیل کنید.";
  const business = businessDescription ? "درباره فروشگاه: " + businessDescription : "";
  const variants: [string, string, string] = [
    "معرفی «" + productName + "» در " + storeName + ": " + detail,
    "پیش از تصمیم‌گیری درباره «" + productName + "»، مشخصات ثبت‌شده را بررسی کنید. " + detail,
    storeName + "؛ اطلاعات محصول «" + productName + "». " + detail + (business ? " " + business : "")
  ];
  const callToAction = buildCallToAction(destinationUrl);

  // Readiness is a completeness heuristic, not a prediction of sales performance.
  const readinessScore = Math.max(0, 100
    - (productDescription ? 0 : 25)
    - (businessDescription ? 0 : 15)
    - (hasValidPrice ? 0 : 15)
    - (hasCurrency ? 0 : 10)
    - (destinationUrl ? 0 : 35));
  const audienceHypotheses = [
    "افرادی که به موضوع یا کاربردی که در توضیحات واقعی محصول آمده علاقه‌مندند؛ این فرضیه باید با داده واقعی آزموده شود.",
    "بازدیدکنندگانی که پیش از تصمیم خرید، مشخصات و شرایط محصول را بررسی می‌کنند."
  ];
  const recommendedActions = missingInformation.map(item => "تکمیل " + item);
  if (readinessScore < 100) recommendedActions.push("پیش از استفاده تبلیغاتی، اطلاعات ناقص را با فروشنده تطبیق دهید.");
  else recommendedActions.push("عملکرد محتوا را فقط با داده‌های واقعی بازدید، درخواست و سفارش ارزیابی کنید.");

  return {
    agent: "RINOVYX Smart Marketing Agent",
    version: "0.3.0",
    mode: "local_rules_no_external_ai",
    productName,
    channel: context.channel,
    caption: variants[0],
    variants,
    callToAction,
    destinationUrl,
    missingInformation,
    audienceHypotheses,
    contentStrategy: CHANNEL_STRATEGY[context.channel],
    readinessScore,
    recommendedActions,
    safetyNotes: [
      "متن فقط از اطلاعات ثبت‌شده فروشگاه ساخته شده و ویژگی، تخفیف، موجودی یا تضمین تأییدنشده‌ای اضافه نمی‌کند.",
      "شناخت مخاطب در این نسخه صرفاً فرضیه قاعده‌محور است و نباید به‌عنوان داده یا تحلیل واقعی مشتری معرفی شود.",
      "پیوند مقصد فقط به دامنه رسمی RINOVYX محدود است تا مسیر خرید میانجی حفظ شود و ارتباط مستقیم خریدار و فروشنده شکل نگیرد.",
      "قیمت تا زمان مشخص‌بودن واحد پول و دقت اعشاری معتبر، در متن تبلیغاتی نمایش داده نمی‌شود.",
      "این خروجی پیش‌نویس است؛ انتشار یا ارسال فقط با اتصال معتبر و اجازه صریح فروشنده مجاز است.",
      "پردازش این نسخه با قواعد محلی انجام می‌شود و هیچ درخواست یا هزینه‌ای برای API هوش مصنوعی خارجی ایجاد نمی‌کند."
    ]
  };
}
