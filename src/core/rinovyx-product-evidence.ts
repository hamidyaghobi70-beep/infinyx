/**
 * Provenance-aware product evidence for RINOVYX Smart Marketing Agent.
 *
 * Seller statements remain claims unless independently verified. This module
 * never derives commercial truth from free-form text and is intentionally pure.
 */

export type RinovyxEvidenceSource =
  | "seller_description"
  | "seller_attribute"
  | "platform_record"
  | "manufacturer_document"
  | "image_analysis";

export type RinovyxEvidenceVerification =
  | "seller_declared"
  | "system_verified"
  | "externally_verified"
  | "model_observed";

export interface RinovyxProductFactInput {
  readonly key: string;
  readonly value: string;
  readonly source: RinovyxEvidenceSource;
  readonly sourceId: string;
  readonly verification: RinovyxEvidenceVerification;
  readonly observedAt: string;
  readonly expiresAt?: string | null;
}

export interface RinovyxProductEvidenceInput {
  readonly tenantId: string;
  readonly productId: string;
  readonly category: string | null;
  readonly facts: readonly RinovyxProductFactInput[];
  readonly now?: string;
}

export interface RinovyxProductFact {
  readonly key: string;
  readonly normalizedKey: string;
  readonly value: string;
  readonly normalizedValue: string;
  readonly source: RinovyxEvidenceSource;
  readonly sourceId: string;
  readonly verification: RinovyxEvidenceVerification;
  readonly observedAt: string;
  readonly expiresAt: string | null;
  readonly isFresh: boolean;
}

export interface RinovyxProductEvidenceRecord {
  readonly schemaVersion: 1;
  readonly tenantId: string;
  readonly productId: string;
  readonly category: string | null;
  readonly facts: readonly RinovyxProductFact[];
  readonly verifiedFacts: readonly RinovyxProductFact[];
  readonly sellerClaims: readonly RinovyxProductFact[];
  readonly missingRequirements: readonly string[];
  readonly contradictions: readonly {
    readonly key: string;
    readonly values: readonly string[];
    readonly sourceIds: readonly string[];
  }[];
  readonly blockedClaimKeys: readonly string[];
  readonly readiness: "ready" | "needs_input" | "blocked";
}

const CATEGORY_REQUIREMENTS: readonly { pattern: RegExp; keys: readonly string[] }[] = [
  { pattern: /پوشاک|لباس|کیف|کفش/u, keys: ["جنس", "سایز", "رنگ یا مدل"] },
  { pattern: /زیور|جواهر|اکسسوری/u, keys: ["جنس", "ابعاد یا وزن", "روش نگهداری"] },
  { pattern: /غذا|خوراک|مواد غذایی|شیرینی|نان/u, keys: ["ترکیبات", "وزن یا حجم", "تاریخ و شرایط نگهداری"] },
  { pattern: /آرایشی|بهداشتی|مراقبت/u, keys: ["ترکیبات", "حجم", "روش مصرف و هشدار"] },
  { pattern: /خانه|آشپزخانه|دکور|مبلمان/u, keys: ["جنس", "ابعاد یا ظرفیت", "اقلام همراه"] },
  { pattern: /الکترونیک|موبایل|کامپیوتر|ابزار|قطعات/u, keys: ["مدل دقیق", "مشخصات فنی", "سازگاری"] },
  { pattern: /کتاب|نوشت/u, keys: ["نویسنده یا ناشر", "نسخه یا زبان", "تعداد صفحات یا برگ"] },
  { pattern: /اسباب.?بازی|محصولات کودک|کودک/u, keys: ["رده سنی اعلام‌شده", "جنس", "اجزای همراه", "ابعاد یا تعداد قطعات"] }
];

const KEY_ALIASES: Readonly<Record<string, readonly string[]>> = {
  "جنس": ["جنس", "پارچه", "متریال", "مواد سازنده"],
  "سایز": ["سایز", "اندازه", "ابعاد"],
  "رنگ یا مدل": ["رنگ", "مدل"],
  "ابعاد یا وزن": ["ابعاد", "وزن"],
  "وزن یا حجم": ["وزن", "حجم"],
  "تاریخ و شرایط نگهداری": ["تاریخ", "نگهداری", "ماندگاری"],
  "روش مصرف و هشدار": ["روش مصرف", "نحوه مصرف", "هشدار"],
  "ابعاد یا ظرفیت": ["ابعاد", "ظرفیت"],
  "نویسنده یا ناشر": ["نویسنده", "ناشر"],
  "نسخه یا زبان": ["نسخه", "زبان"],
  "تعداد صفحات یا برگ": ["صفحات", "برگ"],
  "رده سنی اعلام‌شده": ["رده سنی", "سن اعلام‌شده"],
  "اجزای همراه": ["اجزای همراه", "اقلام همراه", "قطعات همراه"],
  "ابعاد یا تعداد قطعات": ["ابعاد", "تعداد قطعات"]
};

function isValidVerificationSource(source: RinovyxEvidenceSource, verification: RinovyxEvidenceVerification): boolean {
  if (source === "seller_description" || source === "seller_attribute") return verification === "seller_declared";
  if (source === "platform_record") return verification === "system_verified";
  if (source === "manufacturer_document") return verification === "externally_verified";
  return source === "image_analysis" && verification === "model_observed";
}

const CANONICAL_KEYS: readonly { canonical: string; aliases: readonly string[] }[] = [
  { canonical: "جنس", aliases: ["پارچه", "متریال", "مواد سازنده"] },
  { canonical: "سایز", aliases: ["اندازه"] },
  { canonical: "رنگ یا مدل", aliases: ["رنگ", "مدل"] },
  { canonical: "وزن یا حجم", aliases: ["وزن", "حجم"] },
  { canonical: "ترکیبات", aliases: ["مواد تشکیل‌دهنده", "مواد اولیه"] },
  { canonical: "تاریخ و شرایط نگهداری", aliases: ["تاریخ", "نگهداری", "ماندگاری"] },
  { canonical: "روش مصرف و هشدار", aliases: ["روش مصرف", "نحوه مصرف", "هشدار"] },
  { canonical: "ابعاد یا ظرفیت", aliases: ["ظرفیت"] },
  { canonical: "نویسنده یا ناشر", aliases: ["نویسنده", "ناشر"] },
  { canonical: "نسخه یا زبان", aliases: ["نسخه", "زبان"] },
  { canonical: "تعداد صفحات یا برگ", aliases: ["صفحات", "برگ"] },
  { canonical: "رده سنی اعلام‌شده", aliases: ["رده سنی", "سن اعلام‌شده"] },
  { canonical: "اجزای همراه", aliases: ["اقلام همراه", "قطعات همراه"] },
  { canonical: "ابعاد یا تعداد قطعات", aliases: ["تعداد قطعات"] }
];

function canonicalizeEvidenceKey(value: string): string {
  const normalized = normalizeRinovyxEvidenceText(value);
  for (const entry of CANONICAL_KEYS) {
    const canonical = normalizeRinovyxEvidenceText(entry.canonical);
    if (canonical === normalized) return canonical;
  }
  for (const entry of CANONICAL_KEYS) {
    if (entry.aliases.some(alias => normalizeRinovyxEvidenceText(alias) === normalized)) {
      return normalizeRinovyxEvidenceText(entry.canonical);
    }
  }
  return normalized;
}
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/u;
const UNSAFE_VALUE_CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u;

export function normalizeRinovyxEvidenceText(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[يى]/gu, "ی")
    .replace(/ك/gu, "ک")
    .replace(/[۰-۹]/gu, digit => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/gu, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[\u200c\s]+/gu, " ")
    .trim()
    .toLocaleLowerCase("fa-IR");
}

const EXPLICIT_ATTRIBUTE_KEYS = new Set([
  "جنس", "پارچه", "متریال", "سایز", "اندازه", "ابعاد", "رنگ", "مدل",
  "ترکیبات", "مواد اولیه", "مواد تشکیل‌دهنده", "وزن", "حجم", "تاریخ تولید",
  "تاریخ انقضا", "شرایط نگهداری", "نگهداری", "روش مصرف", "نحوه مصرف",
  "هشدار", "ظرفیت", "اقلام همراه", "اجزای همراه", "رده سنی", "گروه سنی",
  "نویسنده", "ناشر", "نسخه", "زبان", "تعداد صفحات", "صفحات", "تعداد برگ",
  "مشخصات فنی", "سازگاری", "مدل دقیق", "تعداد قطعات"
].map(value => normalizeRinovyxEvidenceText(value)));

/**
 * Extract only explicitly labeled seller attributes. Free-form prose is never
 * converted into structured facts; commercial fields such as price are not
 * on the allowlist and remain authoritative-platform-only.
 */
export function extractExplicitRinovyxSellerAttributes(
  description: string,
  sourceId: string,
  observedAt: string
): RinovyxProductFactInput[] {
  if (typeof description !== "string" || description.length > 2000 ||
      !validId(sourceId) || !Number.isFinite(Date.parse(observedAt))) return [];
  const facts: RinovyxProductFactInput[] = [];
  const lines = description.split(/\r?\n/u).slice(0, 100);
  lines.forEach((line, index) => {
    const match = /^([^:：]{1,60})[:：]\s*(.{1,500})$/u.exec(line.trim());
    if (!match) return;
    const key = match[1]!.trim();
    const normalizedKey = normalizeRinovyxEvidenceText(key);
    const value = match[2]!.trim();
    if (!EXPLICIT_ATTRIBUTE_KEYS.has(normalizedKey) || !value ||
        UNSAFE_VALUE_CONTROLS.test(value) || facts.length >= 100) return;
    facts.push({
      key,
      value,
      source: "seller_description",
      sourceId: sourceId + ":line:" + (index + 1),
      verification: "seller_declared",
      observedAt
    });
  });
  return facts;
}

function validId(value: string): boolean {
  return typeof value === "string" && value.length > 0 && value.length <= 128 && !CONTROL_CHARS.test(value);
}

function requiredKeyPresent(required: string, facts: readonly RinovyxProductFact[]): boolean {
  const aliases = KEY_ALIASES[required] ?? [required];
  return facts.some(fact => fact.isFresh && aliases.some(alias =>
    fact.normalizedKey.includes(normalizeRinovyxEvidenceText(alias))
  ));
}

export function buildRinovyxProductEvidence(input: RinovyxProductEvidenceInput): RinovyxProductEvidenceRecord {
  if (!input || !validId(input.tenantId) || !validId(input.productId) ||
      !Array.isArray(input.facts) || input.facts.length > 200) {
    throw new TypeError("Invalid tenant-scoped product evidence input.");
  }
  const nowText = input.now ?? new Date().toISOString();
  const now = Date.parse(nowText);
  if (!Number.isFinite(now)) throw new TypeError("Evidence evaluation time must be a valid timestamp.");

  const facts: RinovyxProductFact[] = input.facts.map(item => {
    const invalidFields: string[] = [];
    if (!item || !validId(item.key)) invalidFields.push("key");
    if (!item || !validId(item.sourceId)) invalidFields.push("sourceId");
    if (!item || typeof item.value !== "string" || item.value.trim().length === 0 ||
        item.value.length > 4000 || UNSAFE_VALUE_CONTROLS.test(item.value)) invalidFields.push("value");
    if (!item || !["seller_description", "seller_attribute", "platform_record", "manufacturer_document", "image_analysis"].includes(item.source)) invalidFields.push("source");
    if (!item || !["seller_declared", "system_verified", "externally_verified", "model_observed"].includes(item.verification)) invalidFields.push("verification");
    if (invalidFields.length) throw new TypeError("Invalid product evidence fact: " + invalidFields.join(",") + ".");
    if (!isValidVerificationSource(item.source, item.verification)) {
      throw new TypeError("Evidence verification level does not match its source.");
    }
    const observed = Date.parse(item.observedAt);
    const expires = item.expiresAt ? Date.parse(item.expiresAt) : null;
    if (!Number.isFinite(observed) || (expires !== null && (!Number.isFinite(expires) || expires < observed))) {
      throw new TypeError("Evidence timestamps are invalid.");
    }
    const normalizedKey = canonicalizeEvidenceKey(item.key);
    const normalizedValue = normalizeRinovyxEvidenceText(item.value);
    return {
      key: item.key.trim(), normalizedKey, value: item.value.trim(), normalizedValue,
      source: item.source, sourceId: item.sourceId, verification: item.verification,
      observedAt: new Date(observed).toISOString(),
      expiresAt: expires === null ? null : new Date(expires).toISOString(),
      isFresh: observed <= now && (expires === null || expires >= now)
    };
  });

  const byKey = new Map<string, RinovyxProductFact[]>();
  for (const fact of facts) {
    const group = byKey.get(fact.normalizedKey) ?? [];
    group.push(fact);
    byKey.set(fact.normalizedKey, group);
  }
  const contradictions = [...byKey.entries()]
    .map(([key, group]) => {
      const values = [...new Set(group.filter(f => f.isFresh).map(f => f.normalizedValue))];
      return values.length > 1 ? {
        key,
        values,
        sourceIds: [...new Set(group.filter(f => f.isFresh).map(f => f.sourceId))]
      } : null;
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const category = input.category?.trim() || null;
  const categoryRule = category ? CATEGORY_REQUIREMENTS.find(rule => rule.pattern.test(category)) : undefined;
  const missingRequirements = (categoryRule?.keys ?? ["مشخصات اصلی محصول", "اندازه یا ظرفیت", "شرایط استفاده"])
    .filter(key => !requiredKeyPresent(key, facts));
  const verifiedFacts = facts.filter(f => f.isFresh &&
    (f.verification === "system_verified" || f.verification === "externally_verified"));
  const sellerClaims = facts.filter(f => f.isFresh && f.verification === "seller_declared");
  const blockedClaimKeys = [...new Set([
    ...contradictions.map(item => item.key),
    ...facts.filter(f => !f.isFresh).map(f => f.normalizedKey)
  ])];

  return {
    schemaVersion: 1,
    tenantId: input.tenantId,
    productId: input.productId,
    category,
    facts,
    verifiedFacts,
    sellerClaims,
    missingRequirements,
    contradictions,
    blockedClaimKeys,
    readiness: contradictions.length ? "blocked" : missingRequirements.length ? "needs_input" : "ready"
  };
}
