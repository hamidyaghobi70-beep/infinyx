/**
 * Deterministic marketing intelligence primitives for RINOVYX V1.
 *
 * This module makes strategy selection, funnel reporting, and experiment decisions
 * explicit and testable. It does not infer causality,
 * create customer identities, publish content, or mutate campaign settings.
 */

export type MarketingChannel = "instagram" | "website" | "referral" | "offline";
import type { FunnelEventType } from "./rinovyx-marketing-analytics.js";
import { resolveRinovyxVerticalPack, RINOVYX_VERTICAL_PACK_VERSION, isKnownRinovyxVertical } from "./rinovyx-business-profile.js";

export interface ProductEvidence {
  readonly category?: string | null;
  readonly facts: readonly string[];
}

export interface MarketingStrategyInput {
  readonly channel: MarketingChannel;
  readonly productName: string;
  readonly evidence: ProductEvidence;
  readonly sellerGoal?: "awareness" | "consideration" | "purchase_intent";
}

export interface MarketingStrategy {
  readonly objective: string;
  readonly messagePillar: string;
  readonly recommendedCreative: string;
  readonly requiredEvidence: readonly string[];
  readonly primaryMetric: FunnelEventType;
  readonly metricAvailability: "requires_instrumentation";
  readonly hypothesis: string;
  readonly confidence: "low";
  readonly publishMode: "draft_only";
  readonly verticalId: import("./rinovyx-business-profile.js").RinovyxVerticalId;
  readonly verticalPackVersion: string;
  readonly verticalKnown: boolean;
  readonly prohibitedInferences: readonly string[];
}

export function buildMarketingStrategy(input: MarketingStrategyInput): MarketingStrategy {
  const category = input.evidence.category?.trim() ?? "";
  const verticalPack = resolveRinovyxVerticalPack(category);
  const supplied = input.evidence.facts
    .filter((value): value is string => typeof value === "string")
    .map(value => value.trim().toLocaleLowerCase("fa-IR"))
    .filter(Boolean);
  const evidenceAliases: Readonly<Record<string, readonly string[]>> = {
    "جنس": ["جنس", "پارچه", "متریال", "ساخته‌شده از"],
    "اندازه یا سایز": ["اندازه", "سایز", "ابعاد"],
    "رنگ یا مدل": ["رنگ", "مدل"],
    "ابعاد یا وزن": ["ابعاد", "وزن"],
    "وزن یا حجم": ["وزن", "حجم"],
    "تاریخ و شرایط نگهداری": ["تاریخ", "نگهداری", "ماندگاری"],
    "روش مصرف و هشدارهای سازنده": ["روش مصرف", "نحوه مصرف", "هشدار"],
    "ابعاد یا ظرفیت": ["ابعاد", "ظرفیت"],
    "نویسنده یا ناشر": ["نویسنده", "ناشر"],
    "نسخه یا زبان": ["نسخه", "زبان"],
    "تعداد صفحات یا برگ": ["صفحات", "برگ"],
    "رده سنی اعلام‌شده": ["رده سنی", "سن اعلام‌شده", "سن مناسب"],
    "اجزای همراه": ["اجزای همراه", "اقلام همراه", "قطعات همراه"],
    "ابعاد یا تعداد قطعات": ["ابعاد", "تعداد قطعات"]
  };
  const missing = verticalPack.requiredEvidence
    .filter(required => {
      const aliases = evidenceAliases[required] ?? [required];
      return !supplied.some(fact => aliases.some(alias => fact.includes(alias)));
    });
  const focus = verticalPack.messageFocus;
  const channelMap: Record<MarketingChannel, { objective: string; creative: string; metric: FunnelEventType }> = {
    instagram: { objective: "هدایت مخاطب علاقه‌مند به صفحه رسمی محصول", creative: "یک تصویر واقعی محصول و یک نکته مستند؛ بدون ادعای اثبات‌نشده", metric: "storefront_visit" },
    website: { objective: "کمک به ارزیابی دقیق محصول در ویترین", creative: "نمایش مشخصات ساختاریافته، تصاویر واقعی و شرایط ثبت‌شده", metric: "purchase_inquiry" },
    referral: { objective: "ایجاد بازدید ارجاعی قابل‌اندازه‌گیری", creative: "پیام کوتاه قابل‌بازنشر با یک واقعیت روشن و لینک رسمی", metric: "storefront_visit" },
    offline: { objective: "تبدیل توجه حضوری به بازدید از صفحه رسمی", creative: "QR رسمی همراه با یک دلیل مستند برای بررسی محصول", metric: "storefront_visit" }
  };
  const channel = channelMap[input.channel];
  const goal = input.sellerGoal ?? "consideration";
  const goalCreative: Record<NonNullable<MarketingStrategyInput["sellerGoal"]>, string> = {
    awareness: channel.creative + " هدف آگاهی: نام محصول و یک ویژگی متمایزِ مستند را در نگاه اول روشن کن؛ دعوت به مشاهده ویترین را ساده نگه دار.",
    consideration: channel.creative + " هدف ارزیابی: اطلاعات ناقص و پرسش‌های پیش از خرید را روشن کن تا مخاطب بتواند تناسب محصول را بررسی کند.",
    purchase_intent: channel.creative + " هدف درخواست خرید: مخاطب را به مشاهده شرایط واقعی، موجودی و ثبت درخواست از مسیر رسمی هدایت کن؛ فوریت یا تخفیف نساز."
  };
  const objective = goal === "awareness"
    ? "افزایش بازدید مرتبط از مسیر " + input.channel
    : goal === "purchase_intent"
      ? "افزایش درخواست خرید قابل‌اندازه‌گیری از مسیر " + input.channel
      : channel.objective;
  return {
    objective,
    messagePillar: focus,
    recommendedCreative: goalCreative[goal],
    requiredEvidence: missing,
    primaryMetric: goal === "purchase_intent" ? "purchase_inquiry" : channel.metric,
    metricAvailability: "requires_instrumentation",
    hypothesis: missing.length
      ? "پس از تکمیل مشخصات ناقص، یک پیام متمرکز بر «" + focus + "» را با پیام فعلی مقایسه کن."
      : "نسخه متمرکز بر «" + focus + "» را با نسخه عمومی در همان کانال مقایسه کن.",
    confidence: "low",
    publishMode: "draft_only",
    verticalId: verticalPack.id,
    verticalPackVersion: RINOVYX_VERTICAL_PACK_VERSION,
    verticalKnown: isKnownRinovyxVertical(verticalPack),
    prohibitedInferences: verticalPack.prohibitedInferences
  };
}


export {
  summarizeMarketingFunnel,
  evaluateMarketingExperiment
} from "./rinovyx-marketing-analytics.js";
export type {
  FunnelEventType,
  MarketingFunnelEvent,
  FunnelSummary,
  VariantPerformance,
  ExperimentDecision
} from "./rinovyx-marketing-analytics.js";
