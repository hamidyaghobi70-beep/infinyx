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
  readonly version: "0.2.0";
  readonly mode: "local_rules_no_external_ai";
  readonly productName: string;
  readonly channel: RinovyxMarketingChannel;
  /** First variant retained as the backwards-compatible primary caption. */
  readonly caption: string;
  readonly variants: readonly [string, string, string];
  readonly callToAction: string;
  readonly destinationUrl: string | null;
  readonly missingInformation: readonly string[];
  readonly safetyNotes: readonly string[];
}

const clean = (value: string | null, maximum: number): string =>
  (value ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ").replace(/\s+/gu, " ").trim().slice(0, maximum);

function safeDestination(value: string | null): string | null {
  const candidate = clean(value, 2048);
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function buildCallToAction(channel: RinovyxMarketingChannel, destinationUrl: string | null): string {
  if (destinationUrl) return "برای مشاهده محصول و اطلاعات بیشتر، وارد فروشگاه شوید: " + destinationUrl;
  if (channel === "referral") return "برای دریافت اطلاعات بیشتر، نام فروشگاه را جست‌وجو کنید.";
  if (channel === "offline") return "برای دریافت اطلاعات بیشتر، با فروشگاه تماس بگیرید.";
  return "برای مشاهده محصول و دریافت اطلاعات بیشتر، از فروشگاه بخواهید لینک صفحه محصول را در اختیارتان قرار دهد.";
}

export function createRinovyxMarketingDraft(
  context: RinovyxMarketingProductContext
): RinovyxMarketingDraft {
  const storeName = clean(context.storeName, 160) || "فروشگاه";
  const productName = clean(context.productName, 160) || "محصول";
  const productDescription = clean(context.productDescription, 1000);
  const businessDescription = clean(context.businessDescription, 500);
  const destinationUrl = safeDestination(context.websiteUrl);
  const missingInformation: string[] = [];
  if (!productDescription) missingInformation.push("توضیحات محصول");
  if (!businessDescription) missingInformation.push("معرفی کسب‌وکار");
  if (!/^\d{1,18}$/u.test(context.priceMinorUnits)) missingInformation.push("قیمت معتبر محصول");
  if (!context.currencyCode) missingInformation.push("واحد پول فروشگاه");
  if (!destinationUrl) missingInformation.push("لینک معتبر فروشگاه");

  const detail = productDescription || "برای این محصول هنوز توضیحات کافی ثبت نشده است؛ پیش از انتشار، مشخصات دقیق آن را تکمیل کنید.";
  const business = businessDescription ? "درباره فروشگاه: " + businessDescription : "";
  const variants: [string, string, string] = [
    "محصول " + productName + " در " + storeName + ". " + detail +
      (business ? " " + business : ""),
    "اگر به دنبال اطلاعات بیشتر درباره «" + productName + "» هستید، توضیحات ثبت‌شده فروشگاه " +
      storeName + " را بررسی کنید. " + detail,
    storeName + "؛ معرفی محصول: " + productName + ". " + detail +
      (business ? " " + business : "")
  ];
  const callToAction = buildCallToAction(context.channel, destinationUrl);

  return {
    agent: "RINOVYX Smart Marketing Agent",
    version: "0.2.0",
    mode: "local_rules_no_external_ai",
    productName,
    channel: context.channel,
    caption: variants[0],
    variants,
    callToAction,
    destinationUrl,
    missingInformation,
    safetyNotes: [
      "متن فقط از اطلاعات ثبت‌شده فروشگاه ساخته شده و ویژگی، تخفیف، موجودی یا تضمین تأییدنشده‌ای اضافه نمی‌کند.",
      "قیمت تا زمان مشخص‌بودن واحد پول و دقت اعشاری معتبر، در متن تبلیغاتی نمایش داده نمی‌شود.",
      "این خروجی پیش‌نویس است؛ انتشار یا ارسال فقط با اتصال معتبر و اجازه صریح فروشنده مجاز است.",
      "پردازش این نسخه با قواعد محلی انجام می‌شود و هیچ درخواست یا هزینه‌ای برای API هوش مصنوعی خارجی ایجاد نمی‌کند."
    ]
  };
}
