export type RinovyxSalesReplyTone = "professional" | "friendly" | "concise";

export interface RinovyxSalesReplyContext {
  readonly storeName: string;
  readonly productName: string;
  readonly productDescription: string | null;
  readonly priceLabel: string | null;
  readonly customerMessage: string | null;
  readonly tone: RinovyxSalesReplyTone;
}

export interface RinovyxSalesReplySuggestion {
  readonly agent: "RINOVYX Sales Assistant";
  readonly version: "0.1.0";
  readonly mode: "local_rules_no_external_ai";
  readonly draftReply: string;
  readonly contextUsed: readonly string[];
  readonly missingDetails: readonly string[];
  readonly sellerReviewRequired: true;
  readonly externalMessageSent: false;
  readonly safetyNotes: readonly string[];
}

function clean(value: string | null, maximum: number): string {
  return (value ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ")
    .replace(/\s+/gu, " ").trim().slice(0, maximum);
}

/**
 * Creates a conservative, local-only reply draft from verified store data.
 * It never infers stock, delivery, discounts, guarantees or other commercial terms.
 */
export function createRinovyxSalesReplySuggestion(
  context: RinovyxSalesReplyContext
): RinovyxSalesReplySuggestion {
  const storeName = clean(context.storeName, 160) || "فروشگاه";
  const productName = clean(context.productName, 160) || "محصول";
  const description = clean(context.productDescription, 700);
  const customerMessage = clean(context.customerMessage, 1200);
  const priceLabel = clean(context.priceLabel, 80);
  const missingDetails: string[] = [];
  const contextUsed = ["نام فروشگاه", "نام محصول"];
  if (description) contextUsed.push("توضیحات ثبت‌شده محصول");
  else missingDetails.push("توضیحات دقیق محصول");
  if (priceLabel) contextUsed.push("قیمت ثبت‌شده محصول");
  else missingDetails.push("قیمت و واحد پول معتبر");

  const greeting = context.tone === "concise"
    ? "سلام. "
    : context.tone === "friendly"
      ? "سلام، وقت شما بخیر. ممنون از پیامتان. "
      : "سلام و وقت بخیر. از پیام شما سپاسگزاریم. ";

  const parts = [greeting, "درباره «", productName, "» از ", storeName, "، "];
  if (description) {
    parts.push(description, " ");
  } else {
    parts.push("برای ارائه توضیحات دقیق‌تر، لازم است مشخصات محصول بررسی شود. ");
  }
  if (priceLabel) {
    parts.push("قیمت ثبت‌شده محصول ", priceLabel, " است. ");
  } else {
    parts.push("برای اعلام قیمت نهایی، لطفاً اطلاعات به‌روز فروشگاه بررسی شود. ");
  }
  if (customerMessage) {
    parts.push("برای اینکه دقیق‌تر راهنمایی‌تان کنیم، لطفاً بفرمایید کدام ویژگی یا جزئیات برایتان مهم‌تر است. ");
    contextUsed.push("متن پیام ورودی مشتری (صرفاً برای زمینه؛ بدون تحلیل خودکار ادعاها)");
  } else {
    parts.push("اگر درباره مشخصات یا شرایط خرید پرسشی دارید، بفرمایید تا راهنمایی‌تان کنیم. ");
  }
  parts.push("با احترام، ", storeName);

  return {
    agent: "RINOVYX Sales Assistant",
    version: "0.1.0",
    mode: "local_rules_no_external_ai",
    draftReply: parts.join(""),
    contextUsed,
    missingDetails,
    sellerReviewRequired: true,
    externalMessageSent: false,
    safetyNotes: [
      "این متن فقط پیش‌نویس است و پیش از استفاده باید توسط فروشنده بررسی و تأیید شود.",
      "هیچ پیام یا محتوایی برای مشتری ارسال نشده است.",
      "موجودی، زمان ارسال، تخفیف، ضمانت و شرایط پرداخت حدس زده نمی‌شوند.",
      "تولید متن محلی و مبتنی بر قواعد است؛ از مدل یا سرویس هوش مصنوعی خارجی استفاده نمی‌شود."
    ]
  };
}
