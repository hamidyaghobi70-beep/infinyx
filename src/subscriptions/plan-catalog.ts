/**
 * RINOVYX six-tier plan identity and publication guard.
 *
 * The Founder-approved design catalog is represented here by identity only.
 * Prices, quotas, entitlements, billing and publication remain deliberately
 * unconfigured until separately versioned and activated.
 */

export const RINOVYX_PLAN_CODES = Object.freeze([
  "free",
  "base",
  "professional",
  "commercial",
  "enterprise",
  "special"
] as const);

export type RinovyxPlanCode = (typeof RINOVYX_PLAN_CODES)[number];

export type PlanPublicationState = "draft" | "published" | "retired";

export interface RinovyxPlanCatalogEntry {
  readonly code: RinovyxPlanCode;
  readonly displayNameFa: string;
  readonly displayNameEn: string;
  readonly publicationState: PlanPublicationState;
  readonly priceVersionId: string | null;
  readonly entitlementSetVersionId: string | null;
  readonly effectiveFrom: string | null;
  readonly effectiveUntil: string | null;
}

export type PlanAvailabilityReason =
  | "draft"
  | "retired"
  | "price_not_configured"
  | "entitlements_not_configured"
  | "effective_from_not_configured"
  | "invalid_effective_window"
  | "not_yet_effective"
  | "expired";

export type PlanAvailability =
  | { readonly purchasable: true }
  | { readonly purchasable: false; readonly reason: PlanAvailabilityReason };

const PLAN_CATALOG = Object.freeze([
  Object.freeze({
    code: "free",
    displayNameFa: "رایگان",
    displayNameEn: "Free",
    publicationState: "draft",
    priceVersionId: null,
    entitlementSetVersionId: null,
    effectiveFrom: null,
    effectiveUntil: null
  }),
  Object.freeze({
    code: "base",
    displayNameFa: "پایه",
    displayNameEn: "Base",
    publicationState: "draft",
    priceVersionId: null,
    entitlementSetVersionId: null,
    effectiveFrom: null,
    effectiveUntil: null
  }),
  Object.freeze({
    code: "professional",
    displayNameFa: "حرفه‌ای",
    displayNameEn: "Professional",
    publicationState: "draft",
    priceVersionId: null,
    entitlementSetVersionId: null,
    effectiveFrom: null,
    effectiveUntil: null
  }),
  Object.freeze({
    code: "commercial",
    displayNameFa: "تجاری",
    displayNameEn: "Commercial",
    publicationState: "draft",
    priceVersionId: null,
    entitlementSetVersionId: null,
    effectiveFrom: null,
    effectiveUntil: null
  }),
  Object.freeze({
    code: "enterprise",
    displayNameFa: "سازمانی",
    displayNameEn: "Enterprise",
    publicationState: "draft",
    priceVersionId: null,
    entitlementSetVersionId: null,
    effectiveFrom: null,
    effectiveUntil: null
  }),
  Object.freeze({
    code: "special",
    displayNameFa: "ویژه",
    displayNameEn: "Special",
    publicationState: "draft",
    priceVersionId: null,
    entitlementSetVersionId: null,
    effectiveFrom: null,
    effectiveUntil: null
  })
] satisfies readonly RinovyxPlanCatalogEntry[]);

export function isRinovyxPlanCode(value: string): value is RinovyxPlanCode {
  return (RINOVYX_PLAN_CODES as readonly string[]).includes(value);
}

export function listRinovyxPlans(): readonly RinovyxPlanCatalogEntry[] {
  return PLAN_CATALOG;
}

export function getRinovyxPlan(code: RinovyxPlanCode): RinovyxPlanCatalogEntry {
  const plan = PLAN_CATALOG.find(candidate => candidate.code === code);
  if (!plan) {
    throw new Error("Unknown RINOVYX plan code");
  }
  return plan;
}

export function evaluatePlanAvailability(
  plan: RinovyxPlanCatalogEntry,
  at: Date = new Date()
): PlanAvailability {
  if (plan.publicationState === "draft") return { purchasable: false, reason: "draft" };
  if (plan.publicationState === "retired") return { purchasable: false, reason: "retired" };
  if (!plan.priceVersionId) return { purchasable: false, reason: "price_not_configured" };
  if (!plan.entitlementSetVersionId) return { purchasable: false, reason: "entitlements_not_configured" };
  if (!plan.effectiveFrom) return { purchasable: false, reason: "effective_from_not_configured" };

  const effectiveFrom = Date.parse(plan.effectiveFrom);
  const effectiveUntil = plan.effectiveUntil === null ? null : Date.parse(plan.effectiveUntil);
  const now = at.getTime();

  if (
    !Number.isFinite(effectiveFrom) ||
    (effectiveUntil !== null && !Number.isFinite(effectiveUntil)) ||
    !Number.isFinite(now) ||
    (effectiveUntil !== null && effectiveUntil <= effectiveFrom)
  ) {
    return { purchasable: false, reason: "invalid_effective_window" };
  }
  if (now < effectiveFrom) return { purchasable: false, reason: "not_yet_effective" };
  if (effectiveUntil !== null && now >= effectiveUntil) return { purchasable: false, reason: "expired" };
  return { purchasable: true };
}

export class PlanNotPurchasableError extends Error {
  public readonly code = "plan_not_purchasable";

  public constructor(
    public readonly planCode: RinovyxPlanCode,
    public readonly reason: PlanAvailabilityReason
  ) {
    super(`RINOVYX plan '${planCode}' is not purchasable: ${reason}`);
    this.name = "PlanNotPurchasableError";
  }
}

export function assertPlanPurchasable(
  plan: RinovyxPlanCatalogEntry,
  at: Date = new Date()
): void {
  const availability = evaluatePlanAvailability(plan, at);
  if (!availability.purchasable) {
    throw new PlanNotPurchasableError(plan.code, availability.reason);
  }
}
