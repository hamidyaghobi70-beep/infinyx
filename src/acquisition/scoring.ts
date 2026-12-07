import type {
  AcquisitionProduct,
  DiscoveredProspect,
  ProspectDisposition,
  ProspectSignalKind,
  StoreAcquisitionProfile
} from "./contracts.js";

const BUYING_TERMS: Readonly<Record<string, readonly string[]>> = {
  fa: ["قیمت", "خرید", "سفارش", "موجوده", "موجود است", "چطور بخرم", "ارسال دارید", "اطلاعات بیشتر"],
  en: ["price", "buy", "purchase", "order", "available", "how to buy", "shipping", "details"],
  ar: ["السعر", "شراء", "اشتري", "طلب", "متوفر", "كيف أشتري", "التوصيل", "تفاصيل"]
};

const SIGNAL_WEIGHT: Readonly<Record<ProspectSignalKind, number>> = {
  buying_intent: 12,
  product_question: 10,
  category_interest: 6,
  engagement: 3
};

const TOKEN_STOP_WORDS = new Set([
  "the", "and", "for", "with", "from", "this", "that", "you", "your",
  "برای", "از", "به", "با", "در", "و", "این", "آن", "است", "را",
  "من", "ما", "شما", "على", "في", "من", "هذا", "هذه", "مع"
]);

export function normalizeProspectText(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[يى]/gu, "ی")
    .replace(/ك/gu, "ک")
    .replace(/[\u064B-\u065F\u0670]/gu, "")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function tokens(value: string): Set<string> {
  return new Set(
    normalizeProspectText(value)
      .split(" ")
      .filter(token => token.length > 1 && !TOKEN_STOP_WORDS.has(token))
  );
}

function productText(product: AcquisitionProduct): string {
  return [product.name, product.description ?? "", ...(product.keywords ?? [])].join(" ");
}

function hasBuyingIntent(text: string, locale: string): boolean {
  const terms = BUYING_TERMS[locale] ?? BUYING_TERMS.en!;
  return terms.some(term => text.includes(normalizeProspectText(term)));
}

export interface ProspectScore {
  readonly score: number;
  readonly disposition: ProspectDisposition;
  readonly reasonCodes: readonly string[];
}

export function scoreProspect(
  profile: StoreAcquisitionProfile,
  prospect: DiscoveredProspect,
  aiScore?: number,
  aiReasonCodes: readonly string[] = []
): ProspectScore {
  const text = normalizeProspectText(
    [prospect.publicBio ?? "", prospect.publicContent ?? ""].join(" ")
  );
  const candidateTokens = tokens(text);
  const excluded = (profile.excludedTerms ?? []).some(term =>
    term.trim().length > 0 && text.includes(normalizeProspectText(term))
  );
  if (excluded) {
    return { score: 0, disposition: "discarded", reasonCodes: ["EXCLUDED_TERM"] };
  }

  const productTokens = new Set<string>();
  for (const product of profile.products) {
    for (const token of tokens(productText(product))) productTokens.add(token);
  }
  const matches = [...productTokens].filter(token => candidateTokens.has(token)).length;
  const relevanceScore = Math.min(40, matches * 10);
  const buyingIntent = hasBuyingIntent(text, profile.locale);
  const signalScore = Math.min(
    24,
    prospect.signals.reduce((total, signal) => total + SIGNAL_WEIGHT[signal.kind] * signal.strength, 0)
  );
  const languageMatch = prospect.language?.toLowerCase().startsWith(profile.locale) ?? false;
  const observedTime = Date.parse(prospect.observedAt);
  const recent = Number.isFinite(observedTime) &&
    observedTime <= Date.now() + 60_000 &&
    Date.now() - observedTime <= 14 * 24 * 60 * 60 * 1000;

  const heuristicScore = Math.min(
    100,
    relevanceScore +
      (buyingIntent ? 25 : 0) +
      signalScore +
      (languageMatch ? 6 : 0) +
      (recent ? 5 : 0)
  );
  const boundedAiScore = typeof aiScore === "number" && Number.isFinite(aiScore)
    ? Math.max(0, Math.min(100, aiScore))
    : undefined;
  const score = boundedAiScore === undefined
    ? heuristicScore
    : Math.round(heuristicScore * 0.65 + boundedAiScore * 0.35);

  const reasons: string[] = [];
  if (matches > 0) reasons.push("PRODUCT_RELEVANCE");
  if (buyingIntent) reasons.push("BUYING_INTENT_LANGUAGE");
  if (signalScore > 0) reasons.push("PUBLIC_INTEREST_SIGNAL");
  if (languageMatch) reasons.push("LANGUAGE_MATCH");
  if (recent) reasons.push("RECENT_ACTIVITY");
  for (const reason of aiReasonCodes) {
    if (/^[A-Z][A-Z0-9_]{1,39}$/u.test(reason) && !reasons.includes(reason)) reasons.push(reason);
  }

  return {
    score,
    disposition: score >= 70 ? "qualified" : score >= 40 ? "review" : "discarded",
    reasonCodes: reasons
  };
}
