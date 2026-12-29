export type RinovyxSalesReplyTone = "professional" | "friendly" | "concise";
export type RinovyxSalesCustomerIntent = "price" | "product_details" | "availability" | "shipping" | "payment" | "returns" | "general" | "none";
export interface RinovyxSalesReplyContext {
  readonly storeName: string;
  readonly productName: string;
  readonly productDescription: string | null;
  readonly priceLabel: string | null;
  readonly customerMessage: string | null;
  readonly tone: RinovyxSalesReplyTone;
}
export interface RinovyxSalesReplySuggestion {
  readonly agent: "RINOVYX Smart Marketing Agent";
  readonly capability: "sales_reply_draft";
  readonly version: "0.2.0";
  readonly mode: "local_rules_no_external_ai";
  readonly customerIntent: RinovyxSalesCustomerIntent;
  readonly draftReply: string;
  readonly contextUsed: readonly string[];
  readonly missingDetails: readonly string[];
  readonly suggestedSellerAction: string;
  readonly sellerReviewRequired: true;
  readonly externalMessageSent: false;
  readonly safetyNotes: readonly string[];
}
function clean(value: string | null, maximum: number): string {
  return (value ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ").replace(/\s+/gu, " ").trim().slice(0, maximum);
}
function detectIntent(message: string): RinovyxSalesCustomerIntent {
  if (!message) return "none";
  const normalized = message.toLocaleLowerCase("fa-IR");
  // Prefer specific transaction topics over generic words such as "هزینه" and "دارید".
  if (/(مرجوع|بازگشت|تعویض|پس\s*دادن|ضمانت)/u.test(normalized)) return "returns";
  if (/(پرداخت|کارت\s*به\s*کارت|درگاه|کارمزد|بیعانه|قسط)/u.test(normalized)) return "payment";
  if (/(ارسال|پست|پیک|تحویل|چند\s*روز|زمان\s*رسیدن)/u.test(normalized)) return "shipping";
  if (/(موجود|موجودی|دارید|تموم|تمام\s*شد|انبار)/u.test(normalized)) return "availability";
  if (/(جنس|ابعاد|اندازه|رنگ|کیفیت|مشخصات|ویژگی|مدل|سایز)/u.test(normalized)) return "product_details";
  if (/(قیمت|چنده|چند\s*(تومان|ریال)|هزینه|ارزش)/u.test(normalized)) return "price";
  return "general";
}/** Creates a conservative, local-only reply draft from verified store data. */
export function createRinovyxSalesReplySuggestion(context: RinovyxSalesReplyContext): RinovyxSalesReplySuggestion {
  const storeName = clean(context.storeName, 160) || "فروشگاه";
  const productName = clean(context.productName, 160) || "محصول";
  const description = clean(context.productDescription, 700);
  const customerMessage = clean(context.customerMessage, 1200);
  const priceLabel = clean(context.priceLabel, 80);
  const customerIntent = detectIntent(customerMessage);
  const missingDetails: string[] = [];
  const contextUsed = ["نام فروشگاه", "نام محصول"];
  if (description) contextUsed.push("توضیحات ثبت‌شده محصول"); else missingDetails.push("توضیحات دقیق محصول");
  if (priceLabel) contextUsed.push("قیمت ثبت‌شده محصول"); else missingDetails.push("قیمت و واحد پول معتبر");
  const intentPrompts: Record<Exclude<RinovyxSalesCustomerIntent, "none">, string> = {
    price: priceLabel ? "قیمت بالا بر اساس اطلاعات ثبت‌شده محصول است؛ پیش از ارسال، به‌روز بودن آن را بررسی کنید." : "قیمت معتبر ثبت نشده؛ پیش از پاسخ، قیمت و واحد پول را در پنل بررسی کنید.",
    product_details: description ? "فقط ویژگی‌های درج‌شده در توضیحات محصول را تأیید کنید." : "مشخصات محصول ناقص است؛ پیش از پاسخ، جزئیات را تکمیل کنید.",
    availability: "موجودی در این درخواست بررسی نشده است؛ موجودی فعلی را در پنل کنترل کنید.",
    shipping: "هزینه و زمان ارسال بررسی نشده است؛ مقصد و روش ارسال را کنترل کنید.",
    payment: "روش‌ها و شرایط پرداخت بررسی نشده‌اند؛ فقط روش‌های فعال فروشگاه را اعلام کنید.",
    returns: "شرایط مرجوعی، تعویض و ضمانت بررسی نشده‌اند؛ سیاست ثبت‌شده فروشگاه را کنترل کنید.",
    general: "درخواست مشتری را بررسی کنید و اطلاعات لازم را از پنل تکمیل کنید."
  };
  const greeting = context.tone === "concise" ? "سلام. " : context.tone === "friendly" ? "سلام، وقت شما بخیر. ممنون از پیامتان. " : "سلام و وقت بخیر. از پیام شما سپاسگزاریم. ";
  const parts = [greeting, "درباره «", productName, "» از ", storeName, "، "];
  if (description) parts.push(description, " "); else parts.push("برای ارائه توضیحات دقیق‌تر، لازم است مشخصات محصول بررسی شود. ");
  if (priceLabel) parts.push("قیمت ثبت‌شده محصول ", priceLabel, " است. "); else parts.push("برای اعلام قیمت نهایی، لطفاً اطلاعات به‌روز فروشگاه بررسی شود. ");
  if (customerIntent === "none") parts.push("اگر درباره مشخصات یا شرایط خرید پرسشی دارید، بفرمایید تا راهنمایی‌تان کنیم. ");
  else if (customerIntent === "availability") parts.push("برای اعلام موجودی قطعی، لطفاً موجودی فعلی بررسی شود. ");
  else if (customerIntent === "shipping") parts.push("برای اعلام زمان و هزینه ارسال، لطفاً مقصد و روش ارسال بررسی شود. ");
  else if (customerIntent === "payment") parts.push("برای اعلام شرایط پرداخت، لطفاً روش‌های فعال فروشگاه بررسی شود. ");
  else if (customerIntent === "returns") parts.push("برای اعلام شرایط مرجوعی یا تعویض، لطفاً سیاست ثبت‌شده فروشگاه بررسی شود. ");
  else if (customerIntent === "product_details" && !description) parts.push("برای پاسخ دقیق، ابتدا مشخصات کامل محصول باید بررسی شود. ");
  else if (customerIntent === "price" && !priceLabel) parts.push("برای اعلام قیمت قطعی، ابتدا قیمت به‌روز محصول باید بررسی شود. ");
  else parts.push("اگر جزئیات دیگری مدنظرتان است، بفرمایید تا دقیق‌تر راهنمایی‌تان کنیم. ");
  parts.push("با احترام، ", storeName);
  return {
    agent: "RINOVYX Smart Marketing Agent", capability: "sales_reply_draft", version: "0.2.0", mode: "local_rules_no_external_ai", customerIntent,
    draftReply: parts.join(""), contextUsed, missingDetails,
    suggestedSellerAction: intentPrompts[customerIntent === "none" ? "general" : customerIntent],
    sellerReviewRequired: true, externalMessageSent: false,
    safetyNotes: [
      "این متن فقط پیش‌نویس است و پیش از استفاده باید توسط فروشنده بررسی و تأیید شود.",
      "هیچ پیام یا محتوایی برای مشتری ارسال نشده است.",
      "موجودی، زمان ارسال، تخفیف، ضمانت و شرایط پرداخت حدس زده نمی‌شوند.",
      "تشخیص موضوع پیام محلی و قاعده‌محور است؛ ممکن است نیاز به اصلاح دستی داشته باشد.",
      "تولید متن محلی است و از مدل یا سرویس هوش مصنوعی خارجی استفاده نمی‌کند."
    ]
  };
}
