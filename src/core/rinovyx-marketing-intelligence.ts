/**
 * Deterministic marketing intelligence primitives for RINOVYX V1.
 *
 * This module makes strategy selection, funnel reporting, experiment decisions,
 * and provider spend admission explicit and testable. It does not infer causality,
 * create customer identities, publish content, or mutate campaign settings.
 */

export type MarketingChannel = "instagram" | "website" | "referral" | "offline";
export type FunnelEventType =
  | "storefront_visit"
  | "product_view"
  | "purchase_inquiry"
  | "order_completed"
  | "order_refunded";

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
  readonly hypothesis: string;
  readonly confidence: "low";
  readonly publishMode: "draft_only";
}

const CATEGORY_EVIDENCE: readonly {
  pattern: RegExp;
  focus: string;
  required: readonly string[];
}[] = [
  { pattern: /پوشاک|لباس|کیف|کفش/u, focus: "مشخصات قابل‌اندازه‌گیری و تناسب محصول", required: ["جنس", "اندازه یا سایز", "رنگ یا مدل"] },
  { pattern: /زیور|جواهر|اکسسوری/u, focus: "جنس و جزئیات ساخت قابل‌اثبات", required: ["جنس", "ابعاد یا وزن", "روش نگهداری"] },
  { pattern: /غذا|خوراک|مواد غذایی|شیرینی|نان/u, focus: "ترکیبات و شرایط نگهداری", required: ["ترکیبات", "وزن یا حجم", "تاریخ و شرایط نگهداری"] },
  { pattern: /آرایشی|بهداشتی|مراقبت/u, focus: "ترکیبات و دستور مصرف ثبت‌شده", required: ["ترکیبات", "حجم", "روش مصرف و هشدارهای سازنده"] },
  { pattern: /خانه|آشپزخانه|دکور|مبلمان/u, focus: "ابعاد، متریال و اقلام همراه", required: ["جنس", "ابعاد یا ظرفیت", "اقلام همراه"] },
  { pattern: /الکترونیک|موبایل|کامپیوتر|ابزار|قطعات/u, focus: "مشخصات فنی و سازگاری", required: ["مدل دقیق", "مشخصات فنی", "سازگاری"] },
  { pattern: /کتاب|نوشت/u, focus: "مشخصات نسخه و محتوا", required: ["نویسنده یا ناشر", "نسخه یا زبان", "تعداد صفحات یا برگ"] }
];

export function buildMarketingStrategy(input: MarketingStrategyInput): MarketingStrategy {
  const category = input.evidence.category?.trim() ?? "";
  const rule = CATEGORY_EVIDENCE.find(item => item.pattern.test(category));
  const supplied = input.evidence.facts
    .filter((value): value is string => typeof value === "string")
    .map(value => value.trim().toLocaleLowerCase("fa-IR"))
    .filter(Boolean);
  const evidenceAliases: Readonly<Record<string, readonly string[]>> = {
    "اندازه یا سایز": ["اندازه", "سایز", "ابعاد"],
    "رنگ یا مدل": ["رنگ", "مدل"],
    "ابعاد یا وزن": ["ابعاد", "وزن"],
    "وزن یا حجم": ["وزن", "حجم"],
    "تاریخ و شرایط نگهداری": ["تاریخ", "نگهداری", "ماندگاری"],
    "روش مصرف و هشدارهای سازنده": ["روش مصرف", "نحوه مصرف", "هشدار"],
    "ابعاد یا ظرفیت": ["ابعاد", "ظرفیت"],
    "نویسنده یا ناشر": ["نویسنده", "ناشر"],
    "نسخه یا زبان": ["نسخه", "زبان"],
    "تعداد صفحات یا برگ": ["صفحات", "برگ"]
  };
  const missing = (rule?.required ?? ["جنس یا مشخصات اصلی", "اندازه یا ظرفیت", "شرایط استفاده"])
    .filter(required => {
      const aliases = evidenceAliases[required] ?? [required];
      return !supplied.some(fact => aliases.some(alias => fact.includes(alias)));
    });
  const focus = rule?.focus ?? "هویت محصول و مشخصات قابل‌بررسی";
  const channelMap: Record<MarketingChannel, { objective: string; creative: string; metric: FunnelEventType }> = {
    instagram: { objective: "هدایت مخاطب علاقه‌مند به صفحه رسمی محصول", creative: "یک تصویر واقعی محصول و یک نکته مستند؛ بدون ادعای اثبات‌نشده", metric: "storefront_visit" },
    website: { objective: "کمک به ارزیابی دقیق محصول در ویترین", creative: "نمایش مشخصات ساختاریافته، تصاویر واقعی و شرایط ثبت‌شده", metric: "purchase_inquiry" },
    referral: { objective: "ایجاد بازدید ارجاعی قابل‌اندازه‌گیری", creative: "پیام کوتاه قابل‌بازنشر با یک واقعیت روشن و لینک رسمی", metric: "storefront_visit" },
    offline: { objective: "تبدیل توجه حضوری به بازدید از صفحه رسمی", creative: "QR رسمی همراه با یک دلیل مستند برای بررسی محصول", metric: "storefront_visit" }
  };
  const channel = channelMap[input.channel];
  const goal = input.sellerGoal ?? "consideration";
  const objective = goal === "awareness"
    ? "افزایش بازدید مرتبط از مسیر " + input.channel
    : goal === "purchase_intent"
      ? "افزایش درخواست خرید قابل‌اندازه‌گیری از مسیر " + input.channel
      : channel.objective;
  return {
    objective,
    messagePillar: focus,
    recommendedCreative: channel.creative,
    requiredEvidence: missing,
    primaryMetric: goal === "purchase_intent" ? "purchase_inquiry" : channel.metric,
    hypothesis: missing.length
      ? "پس از تکمیل مشخصات ناقص، یک پیام متمرکز بر «" + focus + "» را با پیام فعلی مقایسه کن."
      : "نسخه متمرکز بر «" + focus + "» را با نسخه عمومی در همان کانال مقایسه کن.",
    confidence: "low",
    publishMode: "draft_only"
  };
}

export interface MarketingFunnelEvent {
  readonly eventId: string;
  readonly campaignId: string;
  readonly variantId: string;
  readonly type: FunnelEventType;
  readonly occurredAt: string;
  /** A declared source label, not proof that marketing caused the event. */
  readonly source?: string | null;
}

export interface FunnelSummary {
  readonly campaignId: string;
  readonly uniqueEvents: number;
  readonly counts: Readonly<Record<FunnelEventType, number>>;
  readonly visitToViewRate: number | null;
  readonly viewToInquiryRate: number | null;
  readonly inquiryToOrderRate: number | null;
  readonly orderRefundRate: number | null;
  readonly sourceCounts: Readonly<Record<string, number>>;
  readonly variants: Readonly<Record<string, Readonly<Record<FunnelEventType, number>>>>;
  readonly attributionWarning: string;
}

const EVENT_TYPES: readonly FunnelEventType[] = [
  "storefront_visit", "product_view", "purchase_inquiry", "order_completed", "order_refunded"
];

export function summarizeMarketingFunnel(
  campaignId: string,
  events: readonly MarketingFunnelEvent[]
): FunnelSummary {
  const counts: Record<FunnelEventType, number> = {
    storefront_visit: 0, product_view: 0, purchase_inquiry: 0, order_completed: 0, order_refunded: 0
  };
  const seen = new Set<string>();
  const sources = Object.create(null) as Record<string, number>;
  const variants = Object.create(null) as Record<string, Record<FunnelEventType, number>>;
  let uniqueEvents = 0;
  for (const event of events) {
    if (event.campaignId !== campaignId || !event.eventId || event.eventId.length > 128 ||
        !event.variantId || event.variantId.trim() !== event.variantId || event.variantId.length > 64 ||\n        /[\\u0000-\\u001f\\u007f-\\u009f]/u.test(event.variantId) || seen.has(event.eventId) ||
        !EVENT_TYPES.includes(event.type) || !Number.isFinite(Date.parse(event.occurredAt))) continue;
    seen.add(event.eventId);
    uniqueEvents += 1;
    counts[event.type] += 1;
    variants[event.variantId] ??= {
      storefront_visit: 0, product_view: 0, purchase_inquiry: 0, order_completed: 0, order_refunded: 0
    };
    variants[event.variantId]![event.type] += 1;
    const source = event.source?.trim().slice(0, 64);
    if (source) sources[source] = (sources[source] ?? 0) + 1;
  }
  const rate = (numerator: number, denominator: number): number | null =>
    denominator > 0 ? Number((numerator / denominator).toFixed(4)) : null;
  return {
    campaignId,
    uniqueEvents,
    counts,
    visitToViewRate: rate(counts.product_view, counts.storefront_visit),
    viewToInquiryRate: rate(counts.purchase_inquiry, counts.product_view),
    inquiryToOrderRate: rate(counts.order_completed, counts.purchase_inquiry),
    orderRefundRate: rate(counts.order_refunded, counts.order_completed),
    sourceCounts: sources,
    variants,
    attributionWarning: "این گزارش فقط رویدادهای ثبت‌شده با شناسه کمپین را خلاصه می‌کند؛ هم‌زمانی یا منبع ثبت‌شده، علت قطعی خرید را اثبات نمی‌کند."
  };
}

export interface VariantPerformance {
  readonly variantId: string;
  readonly eligibleVisits: number;
  readonly purchaseInquiries: number;
}

export interface ExperimentDecision {
  readonly status: "insufficient_data" | "no_clear_winner" | "candidate_winner";
  readonly recommendedVariantId: string | null;
  readonly reason: string;
  readonly requiresOwnerReview: true;
}

export function evaluateMarketingExperiment(
  variants: readonly VariantPerformance[],
  minimumVisits = 30,
  minimumRelativeLift = 0.1
): ExperimentDecision {
  if (variants.length !== 2 || !Number.isInteger(minimumVisits) || minimumVisits < 1 ||
      !Number.isFinite(minimumRelativeLift) || minimumRelativeLift < 0 ||
      new Set(variants.map(v => v.variantId)).size !== variants.length) {
    return { status: "insufficient_data", recommendedVariantId: null, reason: "این آزمون فقط برای مقایسه از پیش تعیین‌شده دو نسخه با شناسه یکتا معتبر است.", requiresOwnerReview: true };
  }
  if (variants.some(v => !v.variantId || !Number.isFinite(v.eligibleVisits) ||
      !Number.isFinite(v.purchaseInquiries) || !Number.isInteger(v.eligibleVisits) ||
      !Number.isInteger(v.purchaseInquiries) || v.eligibleVisits < 0 ||
      v.purchaseInquiries < 0 || v.purchaseInquiries > v.eligibleVisits)) {
    return { status: "insufficient_data", recommendedVariantId: null, reason: "داده‌های ورودی ناقص یا ناسازگارند.", requiresOwnerReview: true };
  }
  if (variants.some(v => v.eligibleVisits < minimumVisits)) {
    return { status: "insufficient_data", recommendedVariantId: null, reason: "هر نسخه هنوز به حداقل بازدید تعیین‌شده نرسیده است.", requiresOwnerReview: true };
  }
  const ranked = [...variants].sort((a, b) =>
    (b.purchaseInquiries / b.eligibleVisits) - (a.purchaseInquiries / a.eligibleVisits)
  );
  const first = ranked[0]!;
  const second = ranked[1]!;
  const firstRate = first.purchaseInquiries / first.eligibleVisits;
  const secondRate = second.purchaseInquiries / second.eligibleVisits;
  const lift = secondRate === 0 ? (firstRate > 0 ? Number.POSITIVE_INFINITY : 0) : (firstRate - secondRate) / secondRate;
  const pooledRate = (first.purchaseInquiries + second.purchaseInquiries) /
    (first.eligibleVisits + second.eligibleVisits);
  const standardError = Math.sqrt(
    pooledRate * (1 - pooledRate) *
    (1 / first.eligibleVisits + 1 / second.eligibleVisits)
  );
  const zScore = standardError === 0 ? 0 : (firstRate - secondRate) / standardError;
  if (lift < minimumRelativeLift || !Number.isFinite(zScore) || zScore < 1.96) {
    return {
      status: "no_clear_winner",
      recommendedVariantId: null,
      reason: "برتری نسخه برتر هنوز هم‌زمان از آستانه اثر عملی و آزمون تقریبی دو نسبت در سطح ۹۵٪ عبور نکرده است؛ آزمایش را ادامه بده.",
      requiresOwnerReview: true
    };
  }
  return {
    status: "candidate_winner",
    recommendedVariantId: first.variantId,
    reason: "این نسخه فقط نامزد برتری است؛ نتیجه بر پایه آزمون تقریبی دو نسبت در سطح ۹۵٪ و آستانه اثر عملی است. کیفیت داده، تصادفی‌سازی و بازه زمانی باید پیش از هر تغییر بررسی شود.",
    requiresOwnerReview: true
  };
}

export interface ProviderSpendState {
  readonly enabled: boolean;
  readonly monthlyBudgetMinor: number;
  readonly spentMinor: number;
  readonly estimatedRequestCostMinor: number;
  readonly maxCallsPerDay: number;
  readonly callsToday: number;
}

export interface ProviderAdmission {
  readonly allowed: boolean;
  readonly reason: "disabled" | "invalid_budget" | "budget_exhausted" | "daily_limit" | "admitted";
  readonly remainingBudgetMinor: number;
}

export function admitMarketingModelCall(state: ProviderSpendState): ProviderAdmission {
  const values = [state.monthlyBudgetMinor, state.spentMinor, state.estimatedRequestCostMinor, state.maxCallsPerDay, state.callsToday];
  if (!state.enabled) return { allowed: false, reason: "disabled", remainingBudgetMinor: 0 };
  if (values.some(value => !Number.isFinite(value)) || state.monthlyBudgetMinor < 0 ||
      state.spentMinor < 0 || state.estimatedRequestCostMinor < 0 ||
      state.maxCallsPerDay < 0 || state.callsToday < 0) {
    return { allowed: false, reason: "invalid_budget", remainingBudgetMinor: 0 };
  }
  const remaining = Math.max(0, state.monthlyBudgetMinor - state.spentMinor);
  if (state.callsToday >= state.maxCallsPerDay) return { allowed: false, reason: "daily_limit", remainingBudgetMinor: remaining };
  if (state.estimatedRequestCostMinor > remaining || remaining === 0) {
    return { allowed: false, reason: "budget_exhausted", remainingBudgetMinor: remaining };
  }
  return { allowed: true, reason: "admitted", remainingBudgetMinor: remaining };
}
