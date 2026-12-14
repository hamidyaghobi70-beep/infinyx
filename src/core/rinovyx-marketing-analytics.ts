/**
 * Tenant-scoped marketing analytics primitives for RINOVYX V1.
 *
 * Inputs must already be authorized and tenant-filtered by the persistence
 * boundary. These pure functions deduplicate events and report event ratios;
 * they do not infer unique people, paid revenue, or causal attribution.
 */

export type FunnelEventType =
  | "storefront_visit"
  | "product_view"
  | "purchase_inquiry"
  | "order_completed"
  | "order_refunded";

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
  /** Event-count ratios only; these are not user-level conversion rates. */
  readonly productViewEventsPerVisitEvent: number | null;
  readonly purchaseInquiryEventsPerProductViewEvent: number | null;
  readonly completedOrderEventsPerInquiryEvent: number | null;
  readonly refundEventsPerCompletedOrderEvent: number | null;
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
        !event.variantId || event.variantId.trim() !== event.variantId || event.variantId.length > 64 ||
        /[\u0000-\u001f\u007f-\u009f]/u.test(event.variantId) || seen.has(event.eventId) ||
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
    productViewEventsPerVisitEvent: rate(counts.product_view, counts.storefront_visit),
    purchaseInquiryEventsPerProductViewEvent: rate(counts.purchase_inquiry, counts.product_view),
    completedOrderEventsPerInquiryEvent: rate(counts.order_completed, counts.purchase_inquiry),
    refundEventsPerCompletedOrderEvent: rate(counts.order_refunded, counts.order_completed),
    sourceCounts: sources,
    variants,
    attributionWarning: "این گزارش فقط تعداد رویدادهای ثبت‌شده را خلاصه می‌کند. نسبت‌های نمایش‌داده‌شده نسبت حجم رویدادها هستند، نه نرخ تبدیل کاربر یکتا؛ بدون شناسه یکتای بازدیدکننده و ترتیب معتبر رویدادها، تبدیل فردی یا علت قطعی خرید قابل استنتاج نیست."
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

