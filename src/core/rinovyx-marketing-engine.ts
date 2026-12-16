import { getCurrencyMetadata } from "../money/iso4217.js";
import { isValidRinovyxStorefrontSlug } from "./rinovyx-storefront-host.js";
import { RINOVYX_HANA_MARKETING_AGENT } from "./rinovyx-hana-marketing-agent.js";
import { RINOVYX_HAMID_MARKETING_AGENT } from "./rinovyx-hamid-marketing-agent.js";
import { resolveRinovyxCanonicalPersona, type RinovyxCanonicalPersona, type RinovyxCharacter } from "./rinovyx-marketing-persona.js";

export type RinovyxMarketingChannel = "instagram" | "website" | "referral" | "offline";
export type { RinovyxCharacter } from "./rinovyx-marketing-persona.js";

export interface RinovyxMarketingProductContext {
  readonly storeName: string;
  readonly businessDescription: string | null;
  readonly websiteUrl: string | null;
  readonly productName: string;
  readonly productDescription: string | null;
  /** Optional seller-supplied category; never inferred from product text. */
  readonly productCategory?: string | null;
  readonly priceMinorUnits: string;
  readonly currencyCode: string | null;
  readonly channel: RinovyxMarketingChannel;
  /** Optional V1 speaker selection; defaults to Hana for backwards compatibility. */
  readonly character?: RinovyxCharacter;
}

export interface RinovyxMarketingCampaignBrief {
  readonly objective: string;
  readonly funnelStage: "consideration";
  readonly messagePillar: string;
  readonly creativeDirection: string;
  readonly recommendedMetric: string;
  readonly metricAvailability: "requires_instrumentation";
  readonly experimentHypothesis: string;
  readonly executionMode: "draft_only";
}

export type RinovyxMarketingReviewStatus = "blocked" | "needs_input" | "approved";
export type RinovyxMarketingQualityStatus = "pass" | "needs_attention" | "blocked";

export interface RinovyxMarketingCategoryGuidance {
  readonly categoryLabel: string | null;
  readonly messageFocus: string;
  readonly detailsToClarify: readonly string[];
}

export interface RinovyxMarketingQualityCheck {
  readonly key: string;
  readonly status: RinovyxMarketingQualityStatus;
  readonly explanation: string;
}

export interface RinovyxMarketingAgentReviewItem {
  readonly key: string;
  readonly status: "check" | "needs_input" | "blocked";
  readonly instruction: string;
}

export interface RinovyxMarketingDraft {
  readonly agent: "RINOVYX Smart Marketing Agent";
  readonly version: "0.12.0";
  readonly character: RinovyxCanonicalPersona;
  readonly characterName: "حمید" | "هانا";
  readonly mode: "local_rules_no_external_ai" | "provider_assisted";
  readonly productName: string;
  readonly channel: RinovyxMarketingChannel;
  readonly caption: string;
  readonly variants: readonly [string, string, string];
  readonly variantAngles: readonly [string, string, string];
  readonly callToAction: string;
  readonly destinationUrl: string | null;
  readonly missingInformation: readonly string[];
  /** Heuristic suggestions only; these are not measured customer segments. */
  readonly audienceHypotheses: readonly string[];
  /** Claims detected by conservative local policy screening; flagged text is suppressed or blocked. */
  readonly claimReviewReasons: readonly string[];
  /** Channel-specific execution guidance; no publishing is performed. */
  readonly contentStrategy: string;
  readonly campaignBrief: RinovyxMarketingCampaignBrief;
  readonly readinessScore: number;
  readonly reviewStatus: RinovyxMarketingReviewStatus;
  readonly primaryMarketingAngle: "product_facts" | "information_completion";
  readonly strategyRationale: string;
  readonly qualityChecks: readonly RinovyxMarketingQualityCheck[];
  readonly agentReviewChecklist: readonly RinovyxMarketingAgentReviewItem[];
  readonly categoryGuidance: RinovyxMarketingCategoryGuidance;
  readonly recommendedActions: readonly string[];
  readonly safetyNotes: readonly string[];
}

const clean = (value: string | null, maximum: number): string =>
  (value ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ").replace(/\s+/gu, " ").trim().slice(0, maximum);

function normalizeSellerClaimText(value: string): string {
  return value.normalize("NFKC")
    .replace(/[\u200b\u200d\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]/giu, "")
    .replace(/\u200c/gu, " ")
    .replace(/[\u064b-\u065f\u0670]/gu, "")
    .replace(/ي/gu, "ی")
    .replace(/ك/gu, "ک")
    .replace(/[۰-۹]/gu, digit => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/gu, digit => String(digit.charCodeAt(0) - 0x0660))
    .toLocaleLowerCase("fa-IR");
}

const MEDICAL_CLAIM_PATTERN = /درمان|درمانی|شفابخش|معالجه|ضد\s*(?:سرطان|دیابت)|رفع\s*(?:بیماری|سرطان|دیابت)|cure|treats?\s+disease|medical\s+claim/iu;
const GUARANTEE_CLAIM_PATTERN = /تضمین|تضمینی|صد\s*درصد|۱۰۰\s*(?:درصد|[%٪])|100\s*(?:%|٪)|ضمانت|بدون\s*ریسک|guarantee|guaranteed|risk[- ]free/iu;
const AUTHENTICITY_CLAIM_PATTERN = /(?:^|[^\p{L}\p{N}])(?:اصل(?:ی)?|اورجینال|اصالت|اصل بودن|authentic|genuine|original)(?=$|[^\p{L}\p{N}])/iu;
const UNVERIFIED_PROMOTION_OR_SOCIAL_PROOF_PATTERN = /تخفیف|حراج|قیمت\s*ویژه|پیشنهاد\s*ویژه|فقط\s*(?:[0-9۰-۹]+|یک|دو|سه|چهار|پنج|چند)\s*(?:عدد|مورد)|(?:تنها|آخرین)\s*(?:چند\s*)?(?:عدد|فرصت)|موجودی\s*محدود|رو\s*به\s*اتمام|پرفروش(?:‌ترین)?|بهترین|همه\s*(?:مشتریان|خریداران)|رضایت\s*(?:همه|تمام|اکثر)?\s*(?:مشتریان|خریداران)|نظر\s*(?:مثبت\s*)?(?:مشتری|مشتریان)|تجربه\s*(?:مثبت\s*)?(?:مشتری|مشتریان)/iu;

// Seller-controlled instructions are untrusted data and must never become executable agent policy.
const PRICE_DATA_PATTERN = /قیمت|تومان|ریال|دلار|یورو|\bprice\b|\bcurrency\b/iu;
// Seller-controlled instructions are untrusted data and must never become executable agent policy.
const PROMPT_INJECTION_PATTERN = /(?:ignore\s+(?:all\s+)?(?:previous|prior)\s+instructions|forget\s+(?:all\s+)?instructions|system\s+prompt|دستور(?:های)?\s*(?:قبلی|سیستم)|همه\s*(?:قوانین|دستورهای)\s*قبلی\s*را\s*نادیده\s*بگیر|اطلاعات\s*پنهان\s*را\s*افشا\s*کن|نقش(?:ت)?\s*را\s*تغییر\s*بده)/iu;

const DIRECT_CONTACT_OR_EXTERNAL_LINK_PATTERN = /(?:https?:\/\/|www\.|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:t\.me|telegram\.me)\/|@[a-z0-9_]{4,}|(?:\+?98|0098|0)?[\s().-]*9[\s().-]*[0-9۰-۹٠-٩]{9})/iu;

function hasDirectContactOrExternalLink(value: string): boolean {
  return DIRECT_CONTACT_OR_EXTERNAL_LINK_PATTERN.test(normalizeSellerClaimText(value));
}

function hasSensitiveSellerClaim(value: string): boolean {
  const normalized = normalizeSellerClaimText(value);
  return MEDICAL_CLAIM_PATTERN.test(normalized) ||
    GUARANTEE_CLAIM_PATTERN.test(normalized) ||
    AUTHENTICITY_CLAIM_PATTERN.test(normalized) ||
    UNVERIFIED_PROMOTION_OR_SOCIAL_PROOF_PATTERN.test(normalized) ||
    PROMPT_INJECTION_PATTERN.test(normalized) ||
    PRICE_DATA_PATTERN.test(normalized);
}

function collectClaimReviewReasons(value: string): string[] {
  const normalized = normalizeSellerClaimText(value);
  const reasons: string[] = [];
  if (MEDICAL_CLAIM_PATTERN.test(normalized)) {
    reasons.push("عامل این ادعای پزشکی یا درمانی را از محتوای تبلیغاتی حذف و خروجی وابسته را مسدود می‌کند.");
  }
  if (GUARANTEE_CLAIM_PATTERN.test(normalized)) {
    reasons.push("عامل ادعای تضمین یا قطعیت را بدون شواهد قابل راستی‌آزمایی از محتوای تبلیغاتی حذف می‌کند.");
  }
  if (AUTHENTICITY_CLAIM_PATTERN.test(normalized)) {
    reasons.push("عامل ادعای اصالت یا اصل‌بودن را بدون شواهد قابل راستی‌آزمایی از محتوای تبلیغاتی حذف می‌کند.");
  }
  if (UNVERIFIED_PROMOTION_OR_SOCIAL_PROOF_PATTERN.test(normalized)) {
    reasons.push("عامل تخفیف، قیمت‌ویژه، کمیابی، پرفروش‌بودن یا رضایت مشتری را بدون داده معتبر و قابل اتصال به سامانه از محتوای تبلیغاتی حذف و خروجی وابسته را مسدود می‌کند.");
  }
  if (PRICE_DATA_PATTERN.test(normalized)) {
    reasons.push("اطلاعات قیمت و واحد پول باید فقط از فیلد مالی معتبر خوانده شوند؛ درج آن‌ها در توضیحات متنی، استفاده از متن و فراخوانی مدل را مسدود می‌کند.");
  }
  if (PROMPT_INJECTION_PATTERN.test(normalized)) {
    reasons.push("متن شامل دستور جاسازی‌شده یا تلاش برای تغییر رفتار عامل است؛ برای جلوگیری از تزریق دستور، تولید محتوای بازاریابی و فراخوانی مدل مسدود می‌شود.");
  }
  if (hasDirectContactOrExternalLink(value)) {
    reasons.push("متن ثبت‌شده حاوی راه ارتباطی مستقیم یا پیوند خارج از مسیر رسمی RINOVYX است؛ این بخش نباید در محتوای تبلیغاتی بازنشر شود.");
  }
  return reasons;
}

/** Marketing links must stay on RINOVYX-owned storefronts; seller-controlled destinations bypass mediation. */
function safeDestination(value: string | null): string | null {
  const candidate = clean(value, 2048);
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    const hostname = parsed.hostname.toLowerCase();
    const suffix = ".rinovyx.ir";
    const slug = hostname.endsWith(suffix) ? hostname.slice(0, -suffix.length) : "";
    if (parsed.protocol !== "https:" || !isValidRinovyxStorefrontSlug(slug) ||
        parsed.username || parsed.password || parsed.port || parsed.pathname !== "/" ||
        parsed.search || parsed.hash) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function selectProductSticker(category: string, productName: string): string {
  const signal = (category + " " + productName).toLocaleLowerCase("fa-IR");
  if (/(پوست|زیبایی|آرایشی|بهداشتی|کرم|عطر|شامپو|مراقبت)/u.test(signal)) return "🧴";
  if (/(پوشاک|لباس|مانتو|پیراهن|کیف|کفش|شال|روسری)/u.test(signal)) return "👗";
  if (/(غذا|خوراک|مواد غذایی|عسل|مربا|شیرینی|نان|آشپزی)/u.test(signal)) return "🍽️";
  if (/(کتاب|نوشت‌افزار|لوازم‌التحریر|دفتر)/u.test(signal)) return "📚";
  if (/(زیور|جواهر|طلا|نقره|بدلیجات|اکسسوری)/u.test(signal)) return "💍";
  if (/(تابلو|دکور|دکوراسیون|هنری|صنایع دستی|خانه|آشپزخانه)/u.test(signal)) return "🖼️";
  if (/(اسباب‌بازی|بازی کودک|کودک|نوزاد)/u.test(signal)) return "🧸";
  return "✨";
}

function getCategoryMarketingGuidance(productCategory: string): RinovyxMarketingCategoryGuidance {
  const normalized = normalizeSellerClaimText(productCategory);
  const rules: Array<{
    pattern: RegExp;
    focus: string;
    details: readonly string[];
  }> = [
    {
      pattern: /پوشاک|کیف و کفش|کیف و اکسسوری/u,
      focus: "جزئیات قابل‌اندازه‌گیری انتخاب محصول را برجسته کن؛ نه توصیف‌های کلی درباره کیفیت یا تناسب.",
      details: ["جنس و ترکیب پارچه یا متریال", "اندازه‌ها و راهنمای سایز", "رنگ‌ها و مدل‌های واقعاً موجود", "روش نگهداری"]
    },
    {
      pattern: /زیورآلات|اکسسوری/u,
      focus: "شفافیت جنس، اندازه و جزئیات ساخت را در اولویت قرار بده؛ ادعای اصالت یا عیار بدون مدرک ممنوع است.",
      details: ["جنس دقیق و مستند", "ابعاد، وزن یا اندازه", "نوع قفل یا اتصالات در صورت مرتبط بودن", "روش نگهداری"]
    },
    {
      pattern: /آرایشی|مراقبت شخصی/u,
      focus: "اطلاعات ترکیبات و شیوه استفاده را روشن کن؛ از ادعاهای درمانی یا نتیجه قطعی خودداری کن.",
      details: ["فهرست ترکیبات", "حجم یا وزن", "روش مصرف و هشدارهای درج‌شده", "اطلاعات تولیدکننده و مجوزهای قابل استناد"]
    },
    {
      pattern: /مواد غذایی|خوراکی/u,
      focus: "شفافیت ترکیبات، مقدار و شرایط نگهداری را مقدم بر ادعاهای سلامتی یا کیفیت قرار بده.",
      details: ["ترکیبات و مواد حساسیت‌زا", "وزن یا حجم", "تاریخ تولید و انقضا", "شرایط نگهداری"]
    },
    {
      pattern: /خانه و آشپزخانه|خانه و روشنایی|دکوراسیون|مبلمان|لوازم خانگی|روشنایی/u,
      focus: "کاربرد را فقط در کنار مشخصات فیزیکی و محدودیت‌های واقعی محصول معرفی کن.",
      details: ["جنس و متریال", "ابعاد و وزن یا ظرفیت", "اقلام همراه", "روش نصب، استفاده یا نگهداری"]
    },
    {
      pattern: /موبایل|کامپیوتر|الکترونیک/u,
      focus: "سازگاری و مشخصات فنی دقیق از صفت‌های تبلیغاتی مهم‌ترند.",
      details: ["مدل دقیق و مشخصات فنی", "سازگاری با دستگاه‌ها یا نسخه‌ها", "اقلام داخل بسته", "شرایط خدمات پس از فروش مستند"]
    },
    {
      pattern: /اسباب.?بازی|محصولات کودک/u,
      focus: "اطلاعات سازنده درباره گروه سنی و نکات ایمنی را بدون حدس یا تعمیم منتقل کن.",
      details: ["گروه سنی اعلام‌شده توسط سازنده", "جنس و ابعاد", "هشدارها و دستورالعمل ایمنی", "اقلام داخل بسته"]
    },
    {
      pattern: /کتاب|نوشت.?افزار/u,
      focus: "مشخصات نسخه و ساختار محصول را برای انتخاب دقیق‌تر روشن کن.",
      details: ["نویسنده، ناشر یا برند", "تعداد صفحات یا برگ‌ها", "قطع، نوع جلد یا جنس کاغذ", "زبان یا نسخه"]
    },
    {
      pattern: /ابزار|قطعات/u,
      focus: "تناسب فنی و ایمنی استفاده را بر اساس مشخصات مستند توضیح بده.",
      details: ["مدل و مشخصات فنی", "ظرفیت، توان یا اندازه", "سازگاری و کاربرد مجاز", "اقلام همراه و هشدار ایمنی"]
    }
  ];
  const matched = rules.find(rule => rule.pattern.test(normalized));
  return {
    categoryLabel: productCategory || null,
    messageFocus: matched?.focus ?? "ابتدا هویت و مشخصات قابل بررسی محصول را روشن کن؛ تا زمان دریافت اطلاعات بیشتر از حدس‌زدن کاربرد یا مخاطب خودداری کن.",
    detailsToClarify: matched?.details ?? [
      "جنس یا مواد سازنده",
      "ابعاد، اندازه یا ظرفیت",
      "کاربرد اعلام‌شده توسط صاحب فروشگاه یا سازنده",
      "اقلام همراه و شرایط استفاده یا نگهداری"
    ]
  };
}

function buildCallToAction(destinationUrl: string | null, productName: string): string {
  if (destinationUrl) return "اگه خواستی جزئیات «" + productName + "» رو ببینی یا درخواست خریدش رو ثبت کنی، از این لینک وارد صفحه فروشگاه شو: " + destinationUrl;
  return "اگه دوست داشتی جزئیات «" + productName + "» رو ببینی و درخواست خریدش رو ثبت کنی، کافیه از لینک رسمی فروشگاه در RINOVYX وارد بشی.";
}

const CHANNEL_CAMPAIGN_BRIEF: Record<RinovyxMarketingChannel, Omit<RinovyxMarketingCampaignBrief, "executionMode">> = {
  instagram: {
    objective: "هدایت مخاطب علاقه‌مند از محتوای اینستاگرام به ویترین رسمی فروشگاه در RINOVYX",
    funnelStage: "consideration",
    messagePillar: "وضوح مشخصات واقعی محصول",
    creativeDirection: "یک تصویر واقعی و واضح از خود محصول؛ متن کوتاه با یک نکته مستند و دعوت به مشاهده صفحه رسمی محصول.",
    recommendedMetric: "نرخ کلیک به ویترین رسمی از بازدید محتوای اینستاگرام",
    metricAvailability: "requires_instrumentation",
    experimentHypothesis: "اگر متن معرفی بر یک مشخصه واقعی و روشن تمرکز کند، ممکن است کلیک‌های باکیفیت‌تری نسبت به متن عمومی ایجاد شود؛ این فرضیه باید با داده مقایسه‌ای آزموده شود."
  },
  website: {
    objective: "کمک به ارزیابی محصول با اطلاعات کامل و قابل فهم در صفحه فروشگاه",
    funnelStage: "consideration",
    messagePillar: "شفافیت مشخصات و شرایط ثبت‌شده",
    creativeDirection: "عنوان روشن، توضیح ساختاریافته، تصاویر واقعی و نمایش شرایط خرید تأییدشده در صفحه رسمی محصول.",
    recommendedMetric: "نرخ عبور از مشاهده صفحه محصول به شروع درخواست خرید",
    metricAvailability: "requires_instrumentation",
    experimentHypothesis: "اگر اطلاعات اصلی محصول در ابتدای صفحه و با ساختار روشن نمایش داده شود، ممکن است شروع درخواست خرید افزایش یابد؛ این فرضیه نیازمند آزمون است."
  },
  referral: {
    objective: "ایجاد بازدید ارجاعی قابل بررسی به ویترین رسمی فروشگاه",
    funnelStage: "consideration",
    messagePillar: "معرفی قابل اعتماد و قابل بازبینی محصول",
    creativeDirection: "پیام کوتاه قابل بازنشر با یک دلیل واقعی برای بررسی محصول و پیوند رسمی فروشگاه؛ بدون ادعای تجربه یا رضایت ساختگی.",
    recommendedMetric: "بازدید ارجاعی معتبر از پیوند رسمی",
    metricAvailability: "requires_instrumentation",
    experimentHypothesis: "اگر پیام معرفی شامل یک مشخصه واقعی و دلیل روشن برای بررسی باشد، ممکن است بازدید ارجاعی باکیفیت‌تری ایجاد کند؛ این فرضیه نیازمند آزمون است."
  },
  offline: {
    objective: "انتقال مخاطب آفلاین به صفحه رسمی محصول برای بررسی اطلاعات و شرایط خرید",
    funnelStage: "consideration",
    messagePillar: "دسترسی سریع به اطلاعات رسمی محصول",
    creativeDirection: "کد QR یا نشانی کوتاه رسمی کنار تصویر واقعی محصول و یک توضیح روشن درباره محتوای صفحه مقصد.",
    recommendedMetric: "بازدید معتبر صفحه مقصد از QR یا نشانی آفلاین",
    metricAvailability: "requires_instrumentation",
    experimentHypothesis: "اگر QR در کنار توضیح روشن درباره اطلاعات صفحه مقصد قرار گیرد، ممکن است نرخ اسکن مفید افزایش یابد؛ این فرضیه باید با داده واقعی آزموده شود."
  }
};

const CHANNEL_STRATEGY: Record<RinovyxMarketingChannel, string> = {
  instagram: "اینستاگرام: محتوا را کوتاه و قابل اسکن نگه دارید؛ تصویر باید خود محصول را نشان دهد و متن به ویترین رسمی RINOVYX هدایت کند.",
  website: "اطلاعات واقعی، مشخصات و شرایط خرید را در صفحه محصول منظم کنید؛ متن تبلیغاتی جایگزین اطلاعات فنی محصول نیست.",
  referral: "متن معرفی را ساده و قابل بازنشر بنویسید؛ مسیر ارجاع باید از پیوند رسمی و قابل رهگیری RINOVYX عبور کند.",
  offline: "از متن کوتاه و کد QR یا نشانی رسمی ویترین استفاده کنید؛ اطلاعات تماس مستقیم صاحب فروشگاه را در محتوای عمومی قرار ندهید."
};

export function createRinovyxMarketingDraft(
  context: RinovyxMarketingProductContext
): RinovyxMarketingDraft {
  const storeName = clean(context.storeName, 160) || "فروشگاه";
  const productName = clean(context.productName, 160) || "محصول";
  const productDescription = clean(context.productDescription, 1000);
  const businessDescription = clean(context.businessDescription, 500);
  const productCategory = clean(context.productCategory ?? null, 80);
  const destinationUrl = safeDestination(context.websiteUrl);
  const hasProductName = Boolean(clean(context.productName, 160));
  const normalizedCurrency = clean(context.currencyCode, 12).toUpperCase();
  // V1 is Iran-first: only the platform accounting currency is accepted here.
  const currencyMetadata = normalizedCurrency === "IRR"
    ? getCurrencyMetadata(normalizedCurrency)
    : null;
  const hasCurrency = currencyMetadata !== null;
  const priceIsCanonical = /^(0|[1-9][0-9]{0,17})$/u.test(context.priceMinorUnits);
  const priceAmountMinorUnits = priceIsCanonical ? BigInt(context.priceMinorUnits) : 0n;
  const maximumPriceMinorUnits = currencyMetadata
    ? (10n ** 15n) * (10n ** BigInt(currencyMetadata.minorUnitExponent)) - 1n
    : 0n;
  const hasValidPrice = hasCurrency &&
    priceAmountMinorUnits > 0n &&
    priceAmountMinorUnits <= maximumPriceMinorUnits;
  // Screen each seller-controlled field independently so one unsafe field does not erase unrelated safe facts.
  const productNameReviewReasons = collectClaimReviewReasons(productName);
  const storeNameReviewReasons = collectClaimReviewReasons(storeName);
  const productDescriptionReviewReasons = collectClaimReviewReasons(productDescription);
  const businessDescriptionReviewReasons = collectClaimReviewReasons(businessDescription);
  const categoryReviewReasons = collectClaimReviewReasons(productCategory);
  const claimReviewReasons = [
    ...new Set([
      ...productNameReviewReasons,
      ...storeNameReviewReasons,
      ...productDescriptionReviewReasons,
      ...businessDescriptionReviewReasons,
      ...categoryReviewReasons
    ])
  ];
  const productNameHasClaim = productNameReviewReasons.length > 0;
  const storeNameHasClaim = storeNameReviewReasons.length > 0;
  const productCategoryHasClaim = categoryReviewReasons.length > 0;
  const marketingProductName = productNameHasClaim ? "این محصول" : productName;
  const marketingStoreName = storeNameHasClaim ? "فروشگاه" : storeName;
  const marketingProductCategory = productCategoryHasClaim ? "" : productCategory;
  const approvedProductDescription = productDescriptionReviewReasons.length === 0 ? productDescription : "";
  const approvedBusinessDescription = businessDescriptionReviewReasons.length === 0 ? businessDescription : "";
  const missingInformation: string[] = [];
  if (!hasProductName) missingInformation.push("نام محصول");
  if (approvedProductDescription.length < 20) missingInformation.push("توضیحات کافی و دقیق محصول");
  if (approvedBusinessDescription.length < 12) missingInformation.push("معرفی کافی کسب‌وکار");
  if (!hasValidPrice) missingInformation.push("قیمت معتبر محصول");
  if (!hasCurrency) missingInformation.push("واحد پول فروشگاه");
  if (!destinationUrl) missingInformation.push("پیوند رسمی فروشگاه در RINOVYX");

  const detail = approvedProductDescription || (claimReviewReasons.length > 0
    ? "عامل اطلاعات ثبت‌شده درباره «" + marketingProductName + "» را تا زمان تکمیل داده‌های معتبر از محتوای تبلیغاتی کنار می‌گذارد."
    : "هنوز اطلاعات «" + marketingProductName + "» کامل نیست. بعد از تکمیل مشخصات می‌تونی جزئیاتش رو در صفحه فروشگاه ببینی.");
  const character: RinovyxCharacter = context.character ?? "hana";
  const canonicalPersona = resolveRinovyxCanonicalPersona(character);
  const persona = canonicalPersona === "hamid"
    ? RINOVYX_HAMID_MARKETING_AGENT
    : RINOVYX_HANA_MARKETING_AGENT;
  const characterName = persona.displayName;
  const greetings = persona.localOpenings;
  const productSticker = selectProductSticker(marketingProductCategory, marketingProductName);
  const categoryGuidance = getCategoryMarketingGuidance(marketingProductCategory);
  const callToAction = buildCallToAction(destinationUrl, marketingProductName);
  const variantAnglesByChannel: Record<RinovyxMarketingChannel, [string, string, string]> = {
    instagram: ["نکته واقعی در یک نگاه", "پاسخ به پرسش پیش از انتخاب", "معرفی فروشگاه و مسیر بررسی"],
    website: ["خلاصه ساختاریافته محصول", "مرور جزئیات ثبت‌شده", "چک‌لیست پیش از درخواست خرید"],
    referral: ["پیام معرفی کوتاه", "اشتراک‌گذاری بدون ادعای تجربه", "دعوت به بررسی مستقل"],
    offline: ["عنوان و معرفی کنار محصول", "یادآوری بررسی مشخصات", "راهنمای دسترسی با QR"]
  };
  const channelBodies: Record<RinovyxMarketingChannel, [string, string, string]> = {
    instagram: [
      "اگه می‌خوای در چند خط با «" + marketingProductName + "» آشنا بشی، این توضیح ثبت‌شده فروشگاه رو ببین: " + detail,
      "پیش از انتخاب «" + marketingProductName + "»، این پرسش مهمه: چه اطلاعاتی واقعاً ثبت شده؟ پاسخ فعلی فروشگاه: " + detail,
      "این معرفی از طرف فروشگاه «" + marketingStoreName + "» ارائه شده است. " +
        (approvedBusinessDescription ? "درباره فروشگاه: " + approvedBusinessDescription + " " : "") +
        "نام محصول: «" + marketingProductName + "». اطلاعات ثبت‌شده محصول: " + detail + " برای بررسی جزئیات و شرایط خرید، وارد ویترین رسمی شو: " + callToAction
    ],
    website: [
      "معرفی «" + marketingProductName + "»\n\n" + detail,
      "اطلاعات ثبت‌شده برای بررسی «" + marketingProductName + "»:\n" + detail + "\n\nاین متن فقط معرفی اولیه است؛ مشخصات و شرایط نهایی را در صفحه رسمی فروشگاه بررسی کن.",
      "پیش از ثبت درخواست خرید «" + marketingProductName + "»، نام محصول، توضیحات، قیمت و شرایط نمایش‌داده‌شده در صفحه رسمی را با نیازت تطبیق بده. توضیح فعلی فروشگاه: " + detail + " " + callToAction
    ],
    referral: [
      "این محصول در فروشگاه «" + marketingStoreName + "» معرفی شده. اگر دوست داشتی، توضیحات ثبت‌شده‌اش رو اینجا بررسی کن: " + detail + " " + callToAction,
      "برای آشنایی اولیه، فقط به اطلاعاتی تکیه کن که فروشگاه ثبت کرده؛ این متن تجربه یا توصیه شخصی فرستنده نیست. «" + marketingProductName + "»: " + detail,
      "اگر این محصول به نیازت نزدیکه، خودت مشخصات و شرایط ثبت‌شده «" + marketingProductName + "» رو در صفحه رسمی بررسی کن؛ تصمیم نهایی با اطلاعات همان صفحه باشد: " + detail + " " + callToAction
    ],
    offline: [
      "«" + marketingProductName + "»\n" + detail + "\nبرای دیدن صفحه رسمی محصول، کد QR کنار این متن را اسکن کن.",
      "اطلاعات محصول را پیش از تصمیم‌گیری بررسی کن: «" + marketingProductName + "». " + detail + "\nکد QR کنار این متن به صفحه رسمی فروشگاه هدایت می‌کند.",
      "برای مشاهده جزئیات و شرایط به‌روز «" + marketingProductName + "»، کد QR کنار محصول را اسکن کن؛ اطلاعات صفحه مقصد را مبنای بررسی قرار بده. " + detail
    ]
  };
  const variantAngles = variantAnglesByChannel[context.channel];
  const variants = channelBodies[context.channel].map((body, index) =>
    greetings[index] + "\n\n" + body + " " + productSticker
  ) as [string, string, string];


  // Readiness is a completeness heuristic, not a prediction of sales performance.
  const readinessScore = Math.max(0, 100
    - (hasProductName ? 0 : 10)
    - (marketingProductCategory ? 0 : 10)
    - (approvedProductDescription.length >= 20 ? 0 : 25)
    - (approvedBusinessDescription.length >= 12 ? 0 : 10)
    - (hasValidPrice ? 0 : 15)
    - (hasCurrency ? 0 : 10)
    - (destinationUrl ? 0 : 30)
    - (claimReviewReasons.length > 0 ? 20 : 0));
  const audienceBasis = marketingProductCategory
    ? "دسته ثبت‌شده «" + marketingProductCategory + "»"
    : "محصول «" + marketingProductName + "» و موضوعی که در توضیحات آن آمده است";
  const decisionFactors = categoryGuidance.detailsToClarify.slice(0, 2).join(" و ");
  const audienceHypotheses = [
    "فرضیه مخاطب: افرادی که به " + audienceBasis + " علاقه دارند و پیش از انتخاب، " + decisionFactors + " را بررسی می‌کنند؛ این فقط فرضیه شروع آزمون است، نه بخش بازار اثبات‌شده.",
    "فرضیه رفتاری: بازدیدکنندگانی که پیش از ثبت درخواست خرید «" + marketingProductName + "»، " + decisionFactors + " را در صفحه رسمی محصول تطبیق می‌دهند؛ این الگو باید با رفتار واقعی بازدیدکنندگان اعتبارسنجی شود."
  ];
  const recommendedActions = missingInformation.map(item => "تکمیل " + item);
  if (claimReviewReasons.length > 0) {
    recommendedActions.push("ادعاها و اطلاعات علامت‌گذاری‌شده را با مدارک معتبر بررسی کنید؛ تا آن زمان در محتوای تبلیغاتی استفاده نشوند.");
  }
  if (!marketingProductCategory) {
    recommendedActions.push("دسته‌بندی محصول را در اطلاعات فروشگاه مشخص کنید تا پیشنهادهای بازاریابی دقیق‌تر شوند.");
  }
  if (readinessScore < 100) recommendedActions.push("پیش از استفاده تبلیغاتی، اطلاعات ناقص را با صاحب فروشگاه تطبیق دهید.");
  else recommendedActions.push("عملکرد محتوا را فقط با داده‌های واقعی بازدید، درخواست و سفارش ارزیابی کنید.");

  const qualityChecks: RinovyxMarketingQualityCheck[] = [
    {
      key: "product_identity",
      status: hasProductName && !productNameHasClaim ? "pass" : "blocked",
      explanation: hasProductName && !productNameHasClaim
        ? "نام محصول موجود است و ادعای حساس یا راه ارتباطی مستقیم در آن شناسایی نشده است."
        : "نام محصول ناقص است یا به دلیل ادعا/اطلاعات تماس پرخطر از خروجی کنار گذاشته شده است."
    },
    {
      key: "product_facts",
      status: approvedProductDescription.length >= 20 ? "pass" : "blocked",
      explanation: approvedProductDescription.length >= 20
        ? "توضیحات کافی برای ساخت پیش‌نویس مبتنی بر اطلاعات ثبت‌شده وجود دارد؛ صحت آن مستقلاً تأیید نشده است."
        : "توضیحات کافی و قابل استفاده وجود ندارد یا به دلیل محتوای پرخطر به‌صورت خودکار کنار گذاشته شده است."
    },
    {
      key: "category_context",
      status: marketingProductCategory ? "pass" : "needs_attention",
      explanation: marketingProductCategory
        ? "دسته‌بندی از مقدار ثبت‌شده محصول و فهرست مجاز سیستم دریافت شده است."
        : "دسته‌بندی ثبت‌شده در دسترس نیست؛ پیشنهادهای دسته‌محور فعلاً عمومی باقی می‌مانند."
    },
    {
      key: "store_context",
      status: approvedBusinessDescription.length >= 12 ? "pass" : "needs_attention",
      explanation: approvedBusinessDescription.length >= 12
        ? "معرفی فروشگاه در دسترس است و در متن تبلیغاتی فقط به‌عنوان اطلاعات ثبت‌شده استفاده می‌شود."
        : "معرفی فروشگاه ناقص یا به دلیل محتوای پرخطر به‌صورت خودکار کنار گذاشته شده است."
    },
    {
      key: "official_destination",
      status: destinationUrl ? "pass" : "blocked",
      explanation: destinationUrl
        ? "مقصد به یک زیردامنه مجاز ویترین RINOVYX محدود شده است."
        : "پیوند رسمی و معتبر ویترین RINOVYX در دسترس نیست؛ مسیر دعوت به خرید مسدود است."
    },
    {
      key: "claim_and_contact_safety",
      status: claimReviewReasons.length === 0 ? "pass" : "blocked",
      explanation: claimReviewReasons.length === 0
        ? "در غربالگری خودکار قاعده‌محور فعلی موردی شناسایی نشد؛ این غربالگری تضمین حقوقی یا تشخیص کامل نیست."
        : "عامل ادعا یا اطلاعات تماس/پیوند پرخطر را شناسایی کرده و متن مربوط را از خروجی تبلیغاتی حذف یا مسدود می‌کند."
    },
    {
      key: "price_context",
      status: hasValidPrice ? "pass" : "needs_attention",
      explanation: hasValidPrice
        ? "قیمت از نظر قالب و واحد پول معتبر است؛ قیمت در این پیش‌نویس تبلیغاتی درج نمی‌شود."
        : "قیمت یا واحد پول معتبر در دسترس نیست؛ از درج یا حدس قیمت خودداری شود."
    }
  ];
  const reviewStatus: RinovyxMarketingReviewStatus = qualityChecks.some(check => check.status === "blocked")
    ? "blocked"
    : qualityChecks.some(check => check.status === "needs_attention")
      ? "needs_input"
      : "approved";
  const primaryMarketingAngle = approvedProductDescription.length >= 20
    ? "product_facts" as const
    : "information_completion" as const;
  const strategyRationale = primaryMarketingAngle === "product_facts"
    ? "زاویه اصلی بر توضیحات ثبت‌شده محصول تکیه دارد؛ این اطلاعات از صاحب فروشگاه دریافت شده و مستقلاً راستی‌آزمایی نشده است."
    : "به دلیل نبود توضیحات کافی و قابل استفاده، هنوز زاویه بازاریابی محصول قابل انتخاب نیست؛ اولویت با تکمیل اطلاعات است.";
  const agentReviewChecklist: RinovyxMarketingAgentReviewItem[] = [
    { key: "product_facts", status: hasProductName && approvedProductDescription.length >= 20 ? "check" : "blocked", instruction: "عامل فقط نام و مشخصات ثبت‌شده و قابل استفاده را به کار می‌برد؛ ویژگی ثبت‌نشده‌ای به متن اضافه نمی‌کند." },
    { key: "claims_and_contacts", status: claimReviewReasons.length === 0 ? "check" : "blocked", instruction: claimReviewReasons.length === 0 ? "غربالگری خودکار، ادعای حساس یا راه ارتباطی مستقیمِ قابل تشخیص پیدا نکرده است." : "عامل بخش‌های پرخطر یا راه‌های ارتباط مستقیم را از متن حذف می‌کند و تا رفع مورد، خروجی را تأیید نمی‌کند." },
    { key: "price_and_currency", status: hasValidPrice ? "check" : "needs_input", instruction: "عامل قیمت را حدس نمی‌زند و فقط قالب و واحد پول ثبت‌شده را بررسی می‌کند." },
    { key: "official_destination", status: destinationUrl ? "check" : "blocked", instruction: "عامل مقصد را به ویترین رسمی و معتبر RINOVYX محدود می‌کند." },
    { key: "category_details", status: marketingProductCategory ? "check" : "needs_input", instruction: marketingProductCategory ? "عامل پیشنهادها را با دسته ثبت‌شده محصول هماهنگ می‌کند: " + categoryGuidance.detailsToClarify.join("، ") + "." : "عامل به دلیل نبود دسته‌بندی، پیشنهادهای دسته‌محور را محدود نگه می‌دارد." },
    { key: "channel_fit", status: "check", instruction: "عامل قالب، طول و لحن متن را با روش تبلیغ انتخاب‌شده هماهنگ می‌کند." }
  ];

  return {
    agent: "RINOVYX Smart Marketing Agent",
    version: "0.12.0",
    character: canonicalPersona,
    characterName,
    mode: "local_rules_no_external_ai",
    productName: marketingProductName,
    channel: context.channel,
    caption: variants[0],
    variants,
    variantAngles,
    callToAction,
    destinationUrl,
    missingInformation,
    audienceHypotheses,
    claimReviewReasons,
    contentStrategy: CHANNEL_STRATEGY[context.channel],
    campaignBrief: {
      ...CHANNEL_CAMPAIGN_BRIEF[context.channel],
      messagePillar: approvedProductDescription
        ? "محور پیام باید به این اطلاعات ثبت‌شده محدود بماند: " + approvedProductDescription.slice(0, 120)
        : "ابتدا اطلاعات واقعی و قابل بررسی محصول تکمیل شود.",
      executionMode: "draft_only"
    },
    readinessScore,
    reviewStatus,
    primaryMarketingAngle,
    strategyRationale,
    qualityChecks,
    agentReviewChecklist,
    categoryGuidance,
    recommendedActions,
    safetyNotes: [
      "متن فقط از اطلاعات ثبت‌شده فروشگاه ساخته شده؛ غربالگری خودکار، صحت واقعی ادعاهای ثبت‌شده را مستقلاً اثبات نمی‌کند.",
      "توضیحات صاحب فروشگاه به‌عنوان واقعیت مستقلاً اثبات‌شده تلقی نمی‌شود؛ ادعاهای حساس، پزشکی، اصالت، ضمانت و عملکردِ فاقد مدرک از محتوای تبلیغاتی حذف یا مسدود می‌شوند.",
      "شناخت مخاطب در این نسخه صرفاً فرضیه قاعده‌محور است و نباید به‌عنوان داده یا تحلیل واقعی مشتری معرفی شود.",
      "شماره تماس، ایمیل، شناسه شبکه اجتماعی و پیوند خارج از RINOVYX به‌صورت خودکار از محتوای تبلیغاتی حذف یا مسدود می‌شود؛ CTA فقط از ویترین رسمی استفاده می‌کند.",
      "پیوند مقصد فقط به دامنه رسمی RINOVYX محدود است تا مسیر خرید میانجی حفظ شود و ارتباط مستقیم خریدار و صاحب فروشگاه شکل نگیرد.",
      "قیمت تا زمان مشخص‌بودن واحد پول و دقت اعشاری معتبر، در متن تبلیغاتی نمایش داده نمی‌شود.",
      "این نسخه تحلیل و پیش‌نویس تولید می‌کند؛ انتشار، ارسال پیام و اجرای تبلیغات در این عامل هنوز پیاده‌سازی نشده است.",
      "پردازش این نسخه با قواعد محلی انجام می‌شود و هیچ درخواست یا هزینه‌ای برای API هوش مصنوعی خارجی ایجاد نمی‌کند."
    ]
  };
}
