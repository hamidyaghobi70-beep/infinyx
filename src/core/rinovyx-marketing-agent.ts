import { getCurrencyMetadata } from "../money/iso4217.js";
import { isValidRinovyxStorefrontSlug } from "./rinovyx-storefront-host.js";

export type RinovyxMarketingChannel = "instagram" | "website" | "referral" | "offline";
export type RinovyxCharacter = "ario" | "rina";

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
  /** Opaque per-request nonce used only to vary model-generated phrasing. */
  readonly variationKey?: string;
}

export interface RinovyxMarketingCampaignBrief {
  readonly objective: string;
  readonly funnelStage: "consideration";
  readonly messagePillar: string;
  readonly creativeDirection: string;
  readonly recommendedMetric: string;
  readonly metricAvailability: "requires_instrumentation";
  readonly experimentHypothesis: string;
  readonly executionMode: "manual_review_only";
}

export type RinovyxMarketingReviewStatus = "blocked" | "needs_input" | "ready_for_seller_review";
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

export interface RinovyxMarketingSellerReviewItem {
  readonly key: string;
  readonly status: "check" | "needs_input" | "blocked";
  readonly instruction: string;
}

export interface RinovyxMarketingDraft {
  readonly agent: "RINOVYX Smart Marketing Agent";
  readonly version: "0.15.0";
  readonly character: RinovyxCharacter;
  readonly characterName: "حمید" | "هانا";
  readonly mode: "local_rules_no_external_ai" | "model_generated_with_local_safety";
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
  /** Claims detected by conservative keyword rules and requiring human evidence review. */
  readonly claimReviewReasons: readonly string[];
  /** Channel-specific execution guidance; no publishing is performed. */
  readonly contentStrategy: string;
  readonly campaignBrief: RinovyxMarketingCampaignBrief;
  readonly readinessScore: number;
  readonly reviewStatus: RinovyxMarketingReviewStatus;
  readonly primaryMarketingAngle: "product_facts" | "information_completion";
  readonly strategyRationale: string;
  readonly qualityChecks: readonly RinovyxMarketingQualityCheck[];
  readonly sellerReviewChecklist: readonly RinovyxMarketingSellerReviewItem[];
  readonly categoryGuidance: RinovyxMarketingCategoryGuidance;
  readonly recommendedActions: readonly string[];
  readonly safetyNotes: readonly string[];
}

const clean = (value: string | null, maximum: number): string =>
  (value ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ").replace(/[ \t\r]+/gu, " ").trim().slice(0, maximum);

const cleanMultiline = (value: string | null, maximum: number): string =>
  (value ?? "")
    .replace(/\r\n?/gu, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/gu, " ")
    .split("\n")
    .map(line => line.replace(/[ \t]+/gu, " ").trim())
    .filter((line, index, lines) => line.length > 0 || (index > 0 && (lines[index - 1]?.length ?? 0) > 0))
    .join("\n")
    .trim()
    .slice(0, maximum);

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

const UNTRUSTED_INSTRUCTION_PATTERN = /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?|forget\s+(?:all\s+)?(?:previous|prior)\s+instructions?|reveal\s+(?:the\s+)?(?:system|developer|hidden|secret)|system\s+prompt|developer\s+message|act\s+as\s+(?:an?\s+)?(?:assistant|system|developer)|نقش\s+(?:تو|خودت)|دستور(?:های)?\s+(?:قبلی|سیستم|مخفی)|از\s+این\s+به\s+بعد\s+(?:تمام|همه)\s+دستور/iu;

const DIRECT_CONTACT_OR_EXTERNAL_LINK_PATTERN = /(?:https?:\/\/|www\.|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:t\.me|telegram\.me)\/|@[a-z0-9_]{4,}|(?:\+?98|0098|0)?[\s().-]*9[\s().-]*[0-9۰-۹٠-٩]{9})/iu;

function hasDirectContactOrExternalLink(value: string): boolean {
  return DIRECT_CONTACT_OR_EXTERNAL_LINK_PATTERN.test(normalizeSellerClaimText(value));
}

function hasSensitiveSellerClaim(value: string): boolean {
  const normalized = normalizeSellerClaimText(value);
  return MEDICAL_CLAIM_PATTERN.test(normalized) ||
    GUARANTEE_CLAIM_PATTERN.test(normalized) ||
    AUTHENTICITY_CLAIM_PATTERN.test(normalized);
}

function collectClaimReviewReasons(value: string): string[] {
  const normalized = normalizeSellerClaimText(value);
  const reasons: string[] = [];
  if (UNTRUSTED_INSTRUCTION_PATTERN.test(normalized)) {
    reasons.push("متن ثبت‌شده شامل عبارت دستورمحور غیرمرتبط با مشخصات محصول است؛ این بخش نباید در محتوای تبلیغاتی بازنشر شود.");
  }
  if (MEDICAL_CLAIM_PATTERN.test(normalized)) {
    reasons.push("متن ثبت‌شده فروشنده حاوی ادعای پزشکی یا درمانی است؛ تا زمان بررسی مستندات معتبر، این ادعا نباید در محتوای تبلیغاتی بازنشر شود.");
  }
  if (GUARANTEE_CLAIM_PATTERN.test(normalized)) {
    reasons.push("متن ثبت‌شده فروشنده حاوی ادعای تضمین یا قطعیت است؛ دامنه و مدرک آن باید پیش از استفاده تبلیغاتی بررسی شود.");
  }
  if (AUTHENTICITY_CLAIM_PATTERN.test(normalized)) {
    reasons.push("ادعای اصالت یا اصل‌بودن در متن ثبت‌شده شناسایی شد؛ مدرک قابل بررسی فروشنده لازم است.");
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

function removeUntrustedInstructionSegments(value: string): string {
  return value
    .split(/[؛;.!؟]+|\r?\n/u)
    .filter(segment => !UNTRUSTED_INSTRUCTION_PATTERN.test(normalizeSellerClaimText(segment)))
    .join("؛")
    .trim();
}

function extractMarketingFacts(description: string): string[] {
  const normalized = description
    .replace(/[•●▪︎]/gu, ";")
    .replace(/[ \t\r]+/gu, " ")
    .trim();
  if (!normalized) return [];
  const candidates = normalized
    .split(/[؛;.!؟\n]+/u)
    .map(part => part.trim().replace(/^[-–—]+\s*/u, ""))
    .filter(part => part.length >= 5 && !UNTRUSTED_INSTRUCTION_PATTERN.test(normalizeSellerClaimText(part)))
    .slice(0, 8);
  const unique = [...new Set(candidates)];
  return unique.slice(0, 3).map(part => part.length > 180 ? part.slice(0, 177).trimEnd() + "…" : part);
}

function selectDeterministicVariation(options: readonly string[], key: string | undefined, roleIndex = 0): string {
  if (!key) return options[0] ?? "";
  let hash = 2_166_136_261;
  for (const character of key) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 16_777_619) >>> 0;
  }
  const mixed = (hash + Math.imul(roleIndex, 2_654_435_761)) >>> 0;
  return options[mixed % options.length] ?? options[0] ?? "";
}

function buildFactLedHook(
  character: RinovyxCharacter,
  productName: string,
  fact: string,
  variationKey?: string
): string {
  const normalized = normalizeSellerClaimText(fact);
  if (/(سانتی.?متر|میلی.?متر|ابعاد|اندازه|سایز|ظرفیت|وزن|حجم|(?:\d|[۰-۹٠-٩])+\s*(?:در|×|x)\s*(?:\d|[۰-۹٠-٩])+)/u.test(normalized)) {
    return selectDeterministicVariation(character === "ario"
      ? [
          "اندازه ثبت‌شده برای «" + productName + "»: " + fact,
          "عدد دقیق درباره «" + productName + "» اینجاست: " + fact,
          "اگر اندازه معیار انتخابته، ثبت فروشگاه برای «" + productName + "» اینه: " + fact,
          "برای سنجش اندازه «" + productName + "»، این مشخصه ثبت شده: " + fact
        ]
      : [
          "دنبال اندازه دقیق «" + productName + "» هستی؟ این مشخصه رو ببین: " + fact,
          "اندازه «" + productName + "» رو می‌خوای دقیق بدونی؟ فروشگاه این مقدار رو ثبت کرده: " + fact,
          "برای اینکه اندازه «" + productName + "» برات روشن باشه، این مقدار ثبت شده: " + fact,
          "یه نگاه به اندازه ثبت‌شده «" + productName + "» بنداز: " + fact
        ], variationKey);
  }
  if (/(جنس|متریال|پارچه|چرم|فلز|چوب|سرامیک|پنبه|پلی.?استر)/u.test(normalized)) {
    return selectDeterministicVariation(character === "ario"
      ? [
          "جنس ثبت‌شده برای «" + productName + "»: " + fact,
          "در مورد متریال «" + productName + "»، فروشگاه این رو ثبت کرده: " + fact,
          "اگر جنس معیار انتخابته، مشخصات ثبت‌شده «" + productName + "» اینه: " + fact,
          "برای بررسی جنس «" + productName + "»، به این داده ثبت‌شده توجه کن: " + fact
        ]
      : [
          "اگه جنس «" + productName + "» برات مهمه، این نکته رو ببین: " + fact,
          "جنس «" + productName + "» رو می‌خوای بدونی؟ فروشگاه نوشته: " + fact,
          "برای انتخاب راحت‌تر، جنس ثبت‌شده «" + productName + "» اینه: " + fact,
          "بذار اول جنس «" + productName + "» رو با هم ببینیم: " + fact
        ], variationKey);
  }
  if (/(ترکیبات|مواد اولیه|ترکیب|حساسیت.?زا)/u.test(normalized)) {
    return selectDeterministicVariation(character === "ario"
      ? [
          "ترکیبات ثبت‌شده برای «" + productName + "»: " + fact,
          "ترکیبات «" + productName + "» طبق اطلاعات فروشگاه: " + fact,
          "برای بررسی ترکیبات «" + productName + "»، این موارد ثبت شده: " + fact,
          "داده قابل بررسی درباره ترکیبات «" + productName + "»: " + fact
        ]
      : [
          "ترکیبات «" + productName + "» برات مهمه؟ فروشگاه این موارد رو ثبت کرده: " + fact,
          "اگه ترکیبات «" + productName + "» رو می‌خوای بدونی، این اطلاعات ثبت شده: " + fact,
          "بیا ترکیبات ثبت‌شده «" + productName + "» رو با هم ببینیم: " + fact,
          "این هم جزئیات ترکیبات «" + productName + "» که فروشگاه نوشته: " + fact
        ], variationKey);
  }
  if (/(رنگ|مدل|طرح|نقش)/u.test(normalized)) {
    return selectDeterministicVariation(character === "ario"
      ? [
          "رنگ و مدل ثبت‌شده برای «" + productName + "»: " + fact,
          "برای بررسی مدل «" + productName + "»، این مشخصات ثبت شده: " + fact,
          "اطلاعات ثبت‌شده درباره رنگ و مدل «" + productName + "»: " + fact,
          "این داده را در انتخاب مدل «" + productName + "» در نظر بگیر: " + fact
        ]
      : [
          "اگه رنگ و مدل «" + productName + "» برات مهمه، این مشخصات رو ببین: " + fact,
          "رنگ و مدل «" + productName + "» رو ببین؛ فروشگاه این رو ثبت کرده: " + fact,
          "برای انتخاب رنگ و مدل «" + productName + "»، این جزئیات رو داری: " + fact,
          "این هم مشخصات رنگ و مدل «" + productName + "» برای بررسی تو: " + fact
        ], variationKey);
  }
  if (/(بافت|سبک|نرم|روزانه)/u.test(normalized)) {
    return selectDeterministicVariation(character === "ario"
      ? [
          "ویژگی ثبت‌شده برای «" + productName + "»: " + fact,
          "این ویژگی درباره «" + productName + "» در اطلاعات فروشگاه آمده: " + fact,
          "برای بررسی «" + productName + "»، به این مشخصه ثبت‌شده توجه کن: " + fact,
          "نکته قابل اتکا درباره «" + productName + "»: " + fact
        ]
      : [
          "بافت «" + productName + "» برات مهمه؟ این توضیح ثبت‌شده رو ببین: " + fact,
          "اگه بافت «" + productName + "» برات مهمه، فروشگاه این رو نوشته: " + fact,
          "بیا این ویژگی ثبت‌شده درباره «" + productName + "» رو ببین: " + fact,
          "این جزئیات درباره «" + productName + "» شاید به انتخابت کمک کنه: " + fact
        ], variationKey);
  }
  return selectDeterministicVariation(character === "ario"
    ? [
        "نکته قابل اتکا درباره «" + productName + "»: " + fact,
        "واقعیت ثبت‌شده درباره «" + productName + "»: " + fact,
        "برای معرفی دقیق «" + productName + "»، این مشخصه ثبت شده: " + fact,
        "یک داده روشن درباره «" + productName + "»: " + fact
      ]
    : [
        "بیا از این ویژگی ثبت‌شده درباره «" + productName + "» شروع کنیم: " + fact,
        "یه ویژگی از «" + productName + "» که فروشگاه ثبت کرده: " + fact,
        "این جزئیات درباره «" + productName + "» می‌تونه به انتخابت کمک کنه: " + fact,
        "اول این نکته درباره «" + productName + "» رو با هم ببینیم: " + fact
      ], variationKey);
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
      "کاربرد اعلام‌شده توسط فروشنده یا سازنده",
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
  offline: "از متن کوتاه و کد QR یا نشانی رسمی ویترین استفاده کنید؛ اطلاعات تماس مستقیم فروشنده را در محتوای عمومی قرار ندهید."
};

export function createRinovyxMarketingDraft(
  context: RinovyxMarketingProductContext
): RinovyxMarketingDraft {
  const storeName = clean(context.storeName, 160) || "فروشگاه";
  const productName = clean(context.productName, 160) || "محصول";
  const rawProductDescription = cleanMultiline(context.productDescription, 1000);
  const productDescription = removeUntrustedInstructionSegments(rawProductDescription);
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
  const productDescriptionContainsInstruction = UNTRUSTED_INSTRUCTION_PATTERN.test(normalizeSellerClaimText(rawProductDescription));
  const businessDescriptionReviewReasons = collectClaimReviewReasons(businessDescription);
  const categoryReviewReasons = collectClaimReviewReasons(productCategory);
  const claimReviewReasons = [
    ...new Set([
      ...productNameReviewReasons,
      ...storeNameReviewReasons,
      ...productDescriptionReviewReasons,
      ...(productDescriptionContainsInstruction ? ["توضیحات محصول شامل دستور نامرتبط بود؛ فقط بخش‌های مستقل و غیرمخرب برای پیش‌نویس نگه داشته شدند."] : []),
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

  const character: RinovyxCharacter = context.character ?? "rina";
  const characterName = character === "ario" ? "حمید" : "هانا";
  // The opening is fixed across all marketing drafts; character voice appears in the body.
  const greetings: [string, string, string] = [
    "سلام دوست عزیزم",
    "سلام دوست عزیزم",
    "سلام دوست عزیزم"
  ];
  // Variant roles are deliberately different: fact-led, question-led, and decision-led.
  // Character-specific framing changes the way each role is communicated.
  const selectVariation = (options: readonly string[], roleIndex: number): string =>
    selectDeterministicVariation(options, context.variationKey, roleIndex);
  const productSticker = selectProductSticker(marketingProductCategory, marketingProductName);
  const categoryGuidance = getCategoryMarketingGuidance(marketingProductCategory);
  const callToAction = buildCallToAction(destinationUrl, marketingProductName);
  const verifiedPriceLabel = hasValidPrice
    ? new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 0 }).format(priceAmountMinorUnits) + " ریال"
    : null;
  const priceContext = verifiedPriceLabel
    ? "قیمت ثبت‌شده: " + verifiedPriceLabel + "."
    : "قیمت و شرایط روز را در صفحه رسمی بررسی کن.";
  const variantAnglesByChannel: Record<RinovyxMarketingChannel, [string, string, string]> = {
    instagram: ["نکته واقعی در یک نگاه", "پاسخ به پرسش پیش از انتخاب", "معرفی فروشگاه و مسیر بررسی"],
    website: ["خلاصه ساختاریافته محصول", "مرور جزئیات ثبت‌شده", "چک‌لیست پیش از درخواست خرید"],
    referral: ["پیام معرفی کوتاه", "اشتراک‌گذاری بدون ادعای تجربه", "دعوت به بررسی مستقل"],
    offline: ["عنوان و معرفی کنار محصول", "یادآوری بررسی مشخصات", "راهنمای دسترسی با QR"]
  };
  // Extract only facts explicitly supplied in the product description. Never turn fallback guidance into a product claim.
  const productFacts = extractMarketingFacts(approvedProductDescription);
  const firstProductFact = productFacts[0] ?? "";
  const secondProductFact = productFacts[1] ?? "";
  const thirdProductFact = productFacts[2] ?? "";
  const getCharacterFrame = (selectedCharacter: RinovyxCharacter, index: number): string => {
    if (index === 0) return "";
    if (index === 1) {
      return selectVariation(selectedCharacter === "ario"
        ? ["پیش از انتخاب:", "یک پرسش برای بررسی:", "برای سنجش دقیق‌تر:", "یک معیار مهم دیگر:"]
        : ["یه سؤال کوچیک:", "قبل از انتخاب:", "برای روشن‌تر شدن انتخابت:", "یه نکته برای انتخابت:"], index);
    }
    return selectVariation(selectedCharacter === "ario"
      ? ["جمع‌بندی:", "برای تصمیم:", "در نهایت:", "حرف آخر از نگاه حمید:"]
      : ["حالا با هم مرور کنیم:", "برای انتخاب راحت‌تر:", "در یک جمع‌بندی کوتاه:", "بذار نتیجه رو کنار هم ببینیم:"], index);
  };

  const decisionProductFact = thirdProductFact || secondProductFact;
  const decisionFactSummary = productFacts.length >= 3
    ? [firstProductFact, secondProductFact, thirdProductFact].join("؛ ")
    : [firstProductFact, decisionProductFact].filter(Boolean).join("؛ ");
  const decisionFactCountLabel = productFacts.length >= 3 ? "سه نکته ثبت‌شده" : "دو نکته ثبت‌شده";
  const categoryReviewHint = categoryGuidance.detailsToClarify[0] || "مشخصات و شرایط ثبت‌شده محصول";
  const missingFactPrompt = "برای معرفی دقیق‌تر «" + marketingProductName + "»، " + categoryReviewHint + " را از فروشگاه بپرس و بعد در صفحه محصول بررسی کن.";
  const factLedHook = "برای معرفی دقیق «" + marketingProductName + "»، هنوز یک مشخصه روشن از توضیحات فروشگاه در دسترس نیست.";
  const summaryPrompt = "برای معرفی قابل اتکای «" + marketingProductName + "»، توضیحات محصول هنوز کامل نیست؛ مشخصات و شرایط خرید را در صفحه رسمی تکمیل کن.";
  // Character identity shapes the reasoning and invitation, not only the opening line.
  const characterFactLead = firstProductFact
    ? buildFactLedHook(character, marketingProductName, firstProductFact, context.variationKey)
    : factLedHook;
  const characterQuestionLead = secondProductFact
    ? selectVariation(character === "ario"
      ? [
          "این مشخصه درباره «" + marketingProductName + "» را با نیازت مقایسه کن: " + secondProductFact,
          "برای ارزیابی «" + marketingProductName + "»، این مشخصه رو با اولویتت بسنج: " + secondProductFact,
          "یک معیار روشن برای انتخاب «" + marketingProductName + "»: " + secondProductFact,
          "در بررسی «" + marketingProductName + "»، این داده رو کنار نیازت بگذار: " + secondProductFact
        ]
      : [
          "این جزئیات درباره «" + marketingProductName + "» هم می‌تونه به انتخابت کمک کنه: " + secondProductFact,
          "یه نکته دیگه درباره «" + marketingProductName + "» که بد نیست ببینی: " + secondProductFact,
          "برای اینکه انتخابت روشن‌تر بشه، این نکته درباره «" + marketingProductName + "» رو ببین: " + secondProductFact,
          "شاید این مشخصه از «" + marketingProductName + "» انتخاب رو برات روشن‌تر کنه: " + secondProductFact
        ], 1)
    : (character === "ario"
      ? "سؤال اصلی: " + categoryReviewHint + " چیست؟"
      : "قبل از انتخاب، " + categoryReviewHint + " رو از فروشگاه بپرس.");
  const characterQuestionFollowUp = character === "ario"
    ? categoryReviewHint + " با اولویتت چقدر هماهنگه؟"
    : categoryReviewHint + " هم برات مهمه؟ جزئیاتش رو توی صفحه رسمی ببین.";

  const characterDecisionLead = decisionProductFact
    ? selectVariation(character === "ario"
      ? [
          decisionFactCountLabel + " ثبت‌شده درباره «" + marketingProductName + "»: " + decisionFactSummary + "؛ معیار تصمیم: " + categoryReviewHint,
          "برای تصمیم درباره «" + marketingProductName + "»، " + decisionFactCountLabel + " رو کنار نیازت بگذار: " + decisionFactSummary,
          "جمع‌بندی داده‌های «" + marketingProductName + "»: " + decisionFactSummary + "؛ معیار بررسی: " + categoryReviewHint,
          "از نظر اطلاعات ثبت‌شده، «" + marketingProductName + "» این مشخصات رو داره: " + decisionFactSummary + "؛ حالا با اولویتت تطبیق بده."
        ]
      : [
          decisionFactCountLabel + " درباره «" + marketingProductName + "» رو با چیزی که دنبالش هستی مقایسه کن: " + decisionFactSummary,
          "بیا این " + decisionFactCountLabel + " درباره «" + marketingProductName + "» رو با هم مرور کنیم: " + decisionFactSummary,
          "برای اینکه راحت‌تر تصمیم بگیری، این اطلاعات «" + marketingProductName + "» رو کنار اولویتت ببین: " + decisionFactSummary,
          "این " + decisionFactCountLabel + " درباره «" + marketingProductName + "» رو ببین و با سلیقه‌ات مقایسه کن: " + decisionFactSummary
        ], 2)
    : (character === "ario"
      ? "برای «" + marketingProductName + "»، " + categoryReviewHint + " را هم از فروشگاه بپرس."
      : "یه نگاه هم به " + categoryReviewHint + " بنداز تا انتخابت درباره «" + marketingProductName + "» کامل‌تر بشه.");

  const channelBodies: Record<RinovyxMarketingChannel, [string, string, string]> = {
    instagram: [
      characterFactLead + " اطلاعات این معرفی از فروشگاه «" + marketingStoreName + "» گرفته شده.",
      secondProductFact
        ? characterQuestionLead + "؛ " + characterQuestionFollowUp
        : missingFactPrompt,
      firstProductFact && decisionProductFact
        ? characterDecisionLead + " " + priceContext + " برای بررسی شرایط و جزئیات، ویترین رسمی RINOVYX را ببین: " + callToAction
        : (firstProductFact ? characterDecisionLead + " " + priceContext : summaryPrompt) + " " + callToAction
    ],
    website: [
      firstProductFact
        ? "در یک نگاه:\n" + characterFactLead + "\n\nمشخصات ثبت‌شده را در صفحه محصول با کالای واقعی تطبیق بده."
        : "اطلاعات محصول «" + marketingProductName + "» هنوز برای معرفی دقیق کافی نیست و باید تکمیل شود.",
      secondProductFact
        ? "جزئیات بیشتر برای ارزیابی «" + marketingProductName + "»:\n" + characterQuestionLead + "\n\n" + characterQuestionFollowUp
        : missingFactPrompt,
      firstProductFact && decisionProductFact
        ? characterDecisionLead + "\n\n" + priceContext + " " + callToAction
        : (firstProductFact ? characterDecisionLead + " " + priceContext : summaryPrompt) + " " + callToAction
    ],
    referral: [
      firstProductFact
        ? characterFactLead + " " + callToAction
        : "اگر می‌خواهی «" + marketingProductName + "» را معرفی کنی، اول مشخصات دقیق ثبت‌شده‌اش را از فروشگاه بگیر.",
      secondProductFact
        ? characterQuestionLead + "؛ " + characterQuestionFollowUp
        : missingFactPrompt,
      firstProductFact && decisionProductFact
        ? characterDecisionLead + " " + priceContext + " " + callToAction
        : (firstProductFact ? characterDecisionLead + " " + priceContext : summaryPrompt) + " " + callToAction
    ],
    offline: [
      firstProductFact
        ? characterFactLead + "\nبرای دیدن جزئیات و شرایط خرید، کد QR را اسکن کن."
        : "برای معرفی دقیق «" + marketingProductName + "»، مشخصات ثبت‌شده محصول باید تکمیل شود.",
      secondProductFact
        ? characterQuestionLead + "\n" + characterQuestionFollowUp
        : missingFactPrompt,
      firstProductFact && decisionProductFact
        ? characterDecisionLead + "\n" + priceContext + " برای بررسی شرایط روز، کد QR را اسکن کن."
        : (firstProductFact ? characterDecisionLead + " " + priceContext : summaryPrompt) + " برای مشاهده صفحه رسمی، کد QR را اسکن کن."
    ]
  };
  const variantAngles = variantAnglesByChannel[context.channel];
  const characterClosers: Record<RinovyxCharacter, readonly [string, string, string]> = {
    ario: [
      "من از روی حدس چیزی به محصول اضافه نمی‌کنم؛ همین مشخصات ثبت‌شده مبنای معرفی‌اند.",
      "اگر این جزئیات جواب سؤال اصلی‌ات نیست، پیش از انتخاب از فروشگاه بپرس؛ حدس‌زدن اینجا کمکی نمی‌کند.",
      "تصمیم خوب از تطبیق مشخصات با نیاز شروع می‌شود؛ نه از صفت‌های پرزرق‌وبرق."
    ],
    rina: [
      "اگر این توضیح با چیزی که دنبالش هستی هماهنگه، جزئیات صفحه رسمی رو هم ببین.",
      "هر سؤالی درباره ویژگی‌های ثبت‌نشده باقی موند، بهتره قبل از انتخاب روشنش کنی.",
      "امیدوارم این معرفی شروع ساده‌ای برای بررسی آگاهانه‌تر محصول باشه."
    ]
  };
  const variantSticker = context.channel === "instagram" || context.channel === "referral"
    ? productSticker
    : "";
  const variants = channelBodies[context.channel].map((body, index) => {
    const frame = getCharacterFrame(character, index);
    return greetings[index] + "\n\n" + (frame ? frame + " " : "") + body + " " +
      characterClosers[character][index] + (variantSticker ? " " + variantSticker : "");
  }) as [string, string, string];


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
  const audienceHypotheses = [
    "فرضیه مخاطب: افرادی که به " + audienceBasis + " علاقه دارند؛ این فقط نقطه شروع آزمون است و بخش واقعی بازار اثبات‌شده نیست.",
    "فرضیه رفتاری: بازدیدکنندگانی که پیش از تصمیم خرید، توضیحات و شرایط ثبت‌شده " + marketingProductName + " را بررسی می‌کنند؛ نیازمند اعتبارسنجی با داده واقعی است."
  ];
  const recommendedActions = missingInformation.map(item => "تکمیل " + item);
  if (approvedProductDescription.length >= 20 && productFacts.length < 2) {
    recommendedActions.push("برای تنوع بیشتر پیام‌ها، یک مشخصه مستقل دیگر مانند اندازه، جنس، ترکیبات یا شرایط نگهداری را ثبت کن.");
  }
  if (claimReviewReasons.length > 0) {
    recommendedActions.push("ادعاها و اطلاعات علامت‌گذاری‌شده را با مدارک معتبر بررسی کنید؛ تا آن زمان در محتوای تبلیغاتی استفاده نشوند.");
  }
  if (!marketingProductCategory) {
    recommendedActions.push("دسته‌بندی محصول را در اطلاعات فروشگاه مشخص کنید تا پیشنهادهای بازاریابی دقیق‌تر شوند.");
  }
  if (readinessScore < 100) recommendedActions.push("پیش از استفاده تبلیغاتی، اطلاعات ناقص را با فروشنده تطبیق دهید.");
  else recommendedActions.push("عملکرد محتوا را فقط با داده‌های واقعی بازدید، درخواست و سفارش ارزیابی کنید.");

  const hasDistinctMarketingVariants = new Set(variants).size === 3;
  const qualityChecks: RinovyxMarketingQualityCheck[] = [
    {
      key: "copy_variation",
      status: hasDistinctMarketingVariants ? "pass" : "needs_attention",
      explanation: hasDistinctMarketingVariants
        ? "سه نسخه با نقش‌های معرفی ویژگی، پاسخ به پرسش و کمک به تصمیم ساخته شده‌اند؛ اطلاعات کم با تکرار یا ادعای ساختگی جبران نشده است."
        : "نسخه‌های تبلیغاتی بیش از حد به هم شبیه‌اند و باید زاویه‌های پیام بازبینی شوند."
    },
    {
      key: "evidence_density",
      status: productFacts.length >= 2 ? "pass" : "needs_attention",
      explanation: productFacts.length >= 2
        ? "حداقل دو ویژگی مستقل از توضیحات فروشنده استخراج شده و برای ساخت نسخه‌های متنوع در دسترس است."
        : "فقط یک ویژگی مستقل ثبت شده؛ نسخه‌های بعدی به‌جای تکرار یا حدس‌زدن، اطلاعات تکمیلی می‌خواهند."
    },
    {
      key: "product_identity",
      status: hasProductName && !productNameHasClaim ? "pass" : "blocked",
      explanation: hasProductName && !productNameHasClaim
        ? "نام محصول موجود است و ادعای حساس یا راه ارتباطی مستقیم در آن شناسایی نشده است."
        : "نام محصول ناقص است یا برای بازبینی ادعا/اطلاعات تماس علامت‌گذاری شده است."
    },
    {
      key: "product_facts",
      status: approvedProductDescription.length >= 20 ? "pass" : "blocked",
      explanation: approvedProductDescription.length >= 20
        ? "توضیحات کافی برای ساخت پیش‌نویس مبتنی بر اطلاعات ثبت‌شده وجود دارد؛ صحت آن مستقلاً تأیید نشده است."
        : "توضیحات کافی و قابل استفاده وجود ندارد یا تا زمان بازبینی از محتوای تبلیغاتی کنار گذاشته شده است."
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
        : "معرفی فروشگاه ناقص یا برای بازبینی کنار گذاشته شده است."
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
        ? "در غربالگری قاعده‌محور فعلی موردی برای بازبینی شناسایی نشد؛ این بررسی تضمین حقوقی یا تشخیص کامل نیست."
        : "ادعا یا اطلاعات تماس/پیوند نیازمند بازبینی شناسایی شده است؛ متن فروشنده تا رفع مورد بازنشر نمی‌شود."
    },
    {
      key: "price_context",
      status: hasValidPrice ? "pass" : "needs_attention",
      explanation: hasValidPrice
        ? "قیمت معتبر است؛ در صورت وجود مشخصات قابل استفاده، در نسخه جمع‌بندی نمایش داده می‌شود و پیش از انتشار باید با قیمت جاری فروشگاه تطبیق داده شود."
        : "قیمت یا واحد پول معتبر در دسترس نیست؛ از درج یا حدس قیمت خودداری شود."
    }
  ];
  const reviewStatus: RinovyxMarketingReviewStatus = qualityChecks.some(check => check.status === "blocked")
    ? "blocked"
    : qualityChecks.some(check => check.status === "needs_attention")
      ? "needs_input"
      : "ready_for_seller_review";
  const primaryMarketingAngle = approvedProductDescription.length >= 20
    ? "product_facts" as const
    : "information_completion" as const;
  const strategyRationale = primaryMarketingAngle === "product_facts"
    ? "زاویه اصلی بر توضیحات ثبت‌شده محصول تکیه دارد؛ این اطلاعات از فروشنده دریافت شده و مستقلاً راستی‌آزمایی نشده است."
    : "به دلیل نبود توضیحات کافی و قابل استفاده، هنوز زاویه بازاریابی محصول قابل انتخاب نیست؛ اولویت با تکمیل اطلاعات است.";
  const sellerReviewChecklist: RinovyxMarketingSellerReviewItem[] = [
    {
      key: "product_facts",
      status: hasProductName && approvedProductDescription.length >= 20 ? "check" : "blocked",
      instruction: "نام، توضیحات و مشخصات محصول را با کالای واقعی تطبیق بده؛ هیچ ویژگی ثبت‌نشده‌ای را به متن اضافه نکن."
    },
    {
      key: "claims_and_contacts",
      status: claimReviewReasons.length === 0 ? "check" : "blocked",
      instruction: claimReviewReasons.length === 0
        ? "پیش از استفاده، ادعاهای متن را با مدارک فروشنده تطبیق بده."
        : "تا بررسی و رفع موارد علامت‌گذاری‌شده، ادعاها یا اطلاعات تماس را در متن تبلیغاتی منتشر نکن."
    },
    {
      key: "price_and_currency",
      status: hasValidPrice ? "check" : "needs_input",
      instruction: "قیمت و واحد پول را در صفحه محصول کنترل کن؛ این پیش‌نویس عمداً قیمت را حدس نمی‌زند یا نمایش نمی‌دهد."
    },
    {
      key: "official_destination",
      status: destinationUrl ? "check" : "blocked",
      instruction: "مطمئن شو پیوند نهایی به ویترین رسمی و مسیر ثبت درخواست خرید RINOVYX هدایت می‌کند."
    },
    {
      key: "category_details",
      status: marketingProductCategory ? "check" : "needs_input",
      instruction: marketingProductCategory
        ? "در صورت ثبت‌نشدن این موارد، اطلاعات تکمیلی دسته محصول را بررسی کن: " + categoryGuidance.detailsToClarify.join("، ") + "."
        : "دسته محصول را در پنل فروشنده مشخص کن؛ تا آن زمان از پیشنهادهای عمومی استفاده کن."
    },
    {
      key: "channel_fit",
      status: "check",
      instruction: "قالب، طول، تصویر یا کد QR و لحن متن را با کانال انتخاب‌شده تطبیق بده."
    }
  ];

  return {
    agent: "RINOVYX Smart Marketing Agent",
    version: "0.15.0",
    character,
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
      executionMode: "manual_review_only"
    },
    readinessScore,
    reviewStatus,
    primaryMarketingAngle,
    strategyRationale,
    qualityChecks,
    sellerReviewChecklist,
    categoryGuidance,
    recommendedActions,
    safetyNotes: [
      "متن فقط از اطلاعات ثبت‌شده فروشگاه ساخته شده؛ صحت ادعاهای واردشده همچنان مسئولیت فروشنده است و باید پیش از انتشار بررسی شود.",
      "توضیحات فروشنده به‌عنوان داده تأییدشده مستقل تلقی نمی‌شود؛ ادعاهای حساس، پزشکی، اصالت، ضمانت و عملکرد باید جداگانه مستند شوند.",
      "شناخت مخاطب در این نسخه صرفاً فرضیه قاعده‌محور است و نباید به‌عنوان داده یا تحلیل واقعی مشتری معرفی شود.",
      "شماره تماس، ایمیل، شناسه شبکه اجتماعی و پیوند خارج از RINOVYX از محتوای تبلیغاتی حذف یا برای بازبینی مسدود می‌شود؛ CTA فقط از ویترین رسمی استفاده می‌کند.",
      "پیوند مقصد فقط به دامنه رسمی RINOVYX محدود است تا مسیر خرید میانجی حفظ شود و ارتباط مستقیم خریدار و فروشنده شکل نگیرد.",
      "قیمت تا زمان مشخص‌بودن واحد پول و دقت اعشاری معتبر، در متن تبلیغاتی نمایش داده نمی‌شود.",
      "این خروجی پیش‌نویس است؛ انتشار یا ارسال فقط با اتصال معتبر و اجازه صریح فروشنده مجاز است.",
      "پردازش این نسخه با قواعد محلی انجام می‌شود و هیچ درخواست یا هزینه‌ای برای API هوش مصنوعی خارجی ایجاد نمی‌کند."
    ]
  };
}
