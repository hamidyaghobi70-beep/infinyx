/**
 * Deterministic, explainable ranking for public, permissioned prospect signals.
 * This module does not collect data, infer sensitive traits, contact people,
 * or claim that a prospect is a confirmed buyer.
 */
export type RinovyxRinaLeadSource = "instagram" | "facebook" | "tiktok" | "telegram" | "linkedin" | "web" | "seller_referral";
export type RinovyxRinaIntent = "looking_to_buy" | "asking_for_price" | "asking_for_recommendation" | "comparing_options" | "general_interest" | "unknown";

export interface RinovyxRinaLeadSignal {
  readonly source: RinovyxRinaLeadSource;
  readonly publicUrl: string;
  readonly observedAt: string;
  readonly categoryMatch: "exact" | "adjacent" | "none";
  readonly intent: RinovyxRinaIntent;
  readonly sellerCanFulfil: boolean;
  readonly sourceAllowsBusinessUse: boolean;
  readonly explicitBusinessContactInvitation: boolean;
  readonly duplicateKey?: string;
}

export interface RinovyxRinaLeadAssessment {
  readonly score: number;
  readonly priority: "high" | "medium" | "low" | "discard";
  readonly reasons: readonly string[];
  readonly eligibleForSellerReview: boolean;
  readonly maySendOutreach: false;
  readonly confirmedCustomer: false;
}

const SOURCES: readonly RinovyxRinaLeadSource[] = Object.freeze(["instagram", "facebook", "tiktok", "telegram", "linkedin", "web", "seller_referral"]);
const INTENTS: readonly RinovyxRinaIntent[] = Object.freeze(["looking_to_buy", "asking_for_price", "asking_for_recommendation", "comparing_options", "general_interest", "unknown"]);
const CATEGORY_MATCHES = ["exact", "adjacent", "none"] as const;
const INTENT_POINTS: Readonly<Record<RinovyxRinaIntent, number>> = Object.freeze({
  looking_to_buy: 45, asking_for_price: 38, asking_for_recommendation: 32,
  comparing_options: 24, general_interest: 10, unknown: 0
});

function validPublicUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2_048) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && url.hostname.length > 0;
  } catch { return false; }
}

function validSignal(signal: unknown): signal is RinovyxRinaLeadSignal {
  if (!signal || typeof signal !== "object" || Array.isArray(signal)) return false;
  const value = signal as Record<string, unknown>;
  return SOURCES.includes(value.source as RinovyxRinaLeadSource) &&
    validPublicUrl(value.publicUrl) &&
    typeof value.observedAt === "string" && value.observedAt.length <= 64 &&
    Number.isFinite(Date.parse(value.observedAt)) &&
    CATEGORY_MATCHES.includes(value.categoryMatch as typeof CATEGORY_MATCHES[number]) &&
    INTENTS.includes(value.intent as RinovyxRinaIntent) &&
    typeof value.sellerCanFulfil === "boolean" &&
    typeof value.sourceAllowsBusinessUse === "boolean" &&
    typeof value.explicitBusinessContactInvitation === "boolean" &&
    (value.duplicateKey === undefined || (typeof value.duplicateKey === "string" && value.duplicateKey.length <= 256));
}

function canonicalDuplicateKey(signal: RinovyxRinaLeadSignal): string {
  if (signal.duplicateKey?.trim()) return signal.source + ":" + signal.duplicateKey.trim().toLowerCase();
  const url = new URL(signal.publicUrl);
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_|fbclid$|gclid$|igshid$)/iu.test(key)) url.searchParams.delete(key);
  }
  return signal.source + ":" + url.toString().replace(/\/$/u, "");
}

function discarded(reason: string): RinovyxRinaLeadAssessment {
  return Object.freeze({ score: 0, priority: "discard", reasons: Object.freeze([reason]), eligibleForSellerReview: false, maySendOutreach: false, confirmedCustomer: false });
}

export function assessRinovyxRinaLead(signal: RinovyxRinaLeadSignal, now = new Date()): RinovyxRinaLeadAssessment {
  if (!validSignal(signal) || !Number.isFinite(now.getTime()) || !signal.sourceAllowsBusinessUse) {
    return discarded("منبع یا مجوز استفاده از داده معتبر نیست.");
  }
  const observedAt = Date.parse(signal.observedAt);
  if (observedAt > now.getTime() + 5 * 60_000) {
    return discarded("زمان ثبت شواهد در آینده است و قابل اعتماد نیست.");
  }
  if (now.getTime() - observedAt > 30 * 24 * 60 * 60_000) {
    return discarded("شواهد قصد خرید بیش از ۳۰ روز قدمت دارد.");
  }
  const reasons: string[] = [];
  let score = INTENT_POINTS[signal.intent];
  if (signal.intent !== "unknown") reasons.push("نشانه قصد خرید: " + signal.intent);
  if (signal.categoryMatch === "exact") { score += 25; reasons.push("نیاز با دسته محصول فروشگاه تطابق مستقیم دارد."); }
  else if (signal.categoryMatch === "adjacent") { score += 12; reasons.push("نیاز به دسته محصول نزدیک است و باید بررسی شود."); }
  else { reasons.push("تطابق دسته محصول تأیید نشده است."); }
  if (signal.sellerCanFulfil) { score += 15; reasons.push("فروشنده توان پاسخ‌گویی به این نیاز را تأیید کرده است."); }
  else { score -= 25; reasons.push("توان تأمین یا تحویل فروشنده تأیید نشده است."); }
  if (signal.explicitBusinessContactInvitation) { score += 10; reasons.push("صاحب محتوا صریحاً راه تماس تجاری را دعوت کرده است."); }
  const ageHours = Math.max(0, (now.getTime() - Date.parse(signal.observedAt)) / 3_600_000);
  const freshness = ageHours <= 24 ? 10 : ageHours <= 72 ? 6 : ageHours <= 168 ? 2 : 0;
  score += freshness;
  if (freshness > 0) reasons.push("نشانه نسبتاً تازه است.");
  score = Math.max(0, Math.min(100, Math.round(score)));
  const priority = score >= 70 ? "high" : score >= 40 ? "medium" : score >= 15 ? "low" : "discard";
  return Object.freeze({ score, priority, reasons: Object.freeze(reasons), eligibleForSellerReview: priority !== "discard", maySendOutreach: false, confirmedCustomer: false });
}

export function rankRinovyxRinaLeads(signals: readonly RinovyxRinaLeadSignal[], now = new Date()) {
  const seen = new Set<string>();
  return Object.freeze(signals.map(signal => {
    const assessment = assessRinovyxRinaLead(signal, now);
    if (!validSignal(signal)) return Object.freeze({ signal, assessment });
    const key = canonicalDuplicateKey(signal);
    if (seen.has(key)) return Object.freeze({ signal, assessment: Object.freeze({ ...assessment, score: 0, priority: "discard" as const, reasons: Object.freeze([...assessment.reasons, "سرنخ تکراری است."]), eligibleForSellerReview: false }) });
    seen.add(key);
    return Object.freeze({ signal, assessment });
  }).sort((a, b) => b.assessment.score - a.assessment.score));
}
