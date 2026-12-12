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
  readonly version: "0.1.0";
  readonly mode: "local_rules_no_external_ai";
  readonly productName: string;
  readonly channel: RinovyxMarketingChannel;
  readonly caption: string;
  readonly callToAction: string;
  readonly destinationUrl: string | null;
  readonly missingInformation: readonly string[];
  readonly safetyNotes: readonly string[];
}

const clean = (value: string | null, maximum: number): string =>
  (value ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ").trim().slice(0, maximum);

export function createRinovyxMarketingDraft(
  context: RinovyxMarketingProductContext
): RinovyxMarketingDraft {
  const storeName = clean(context.storeName, 160) || "فروشگاه";
  const productName = clean(context.productName, 160);
  const productDescription = clean(context.productDescription, 1000);
  const businessDescription = clean(context.businessDescription, 500);
  const missingInformation: string[] = [];
  if (!productDescription) missingInformation.push("توضیحات محصول");
  if (!businessDescription) missingInformation.push("معرفی کسب‌وکار");
  if (!/^\d{1,18}$/u.test(context.priceMinorUnits)) missingInformation.push("قیمت معتبر محصول");
  if (!context.currencyCode) missingInformation.push("واحد پول فروشگاه");

  const detail = productDescription
    ? productDescription
    : "برای دریافت مشخصات دقیق، با فروشگاه در ارتباط باشید.";
  const caption = "با «" + productName + "» از " + storeName + " آشنا شوید. " +
    detail + " برای دریافت اطلاعات بیشتر و بررسی شرایط خرید، به فروشگاه مراجعه کنید.";

  const callToAction = context.channel === "instagram"
    ? "برای مشاهده محصول، وارد لینک فروشگاه شوید یا پیام بدهید."
    : context.channel === "website"
      ? "مشاهده محصول و دریافت اطلاعات بیشتر"
      : context.channel === "referral"
        ? "این محصول را به کسی که ممکن است به آن نیاز داشته باشد معرفی کنید."
        : "برای دریافت اطلاعات بیشتر با فروشگاه تماس بگیرید.";

  return {
    agent: "RINOVYX Smart Marketing Agent",
    version: "0.1.0",
    mode: "local_rules_no_external_ai",
    productName,
    channel: context.channel,
    caption,
    callToAction,
    destinationUrl: context.websiteUrl,
    missingInformation,
    safetyNotes: [
      "متن فقط بر اساس اطلاعات ثبت‌شده فروشگاه تولید شده و ادعای تأییدنشده‌ای اضافه نمی‌کند.",
      "این نسخه فقط پیش‌نویس می‌سازد؛ انتشار یا ارسال بدون اتصال معتبر و اجازه فروشنده انجام نمی‌شود.",
      "پردازش این نسخه محلی و مبتنی بر قواعد است و از هوش مصنوعی خارجی پولی استفاده نمی‌کند."
    ]
  };
}
