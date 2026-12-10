/**
 * Founder-approved RINOVYX V0.1 offer schedule.
 *
 * Commercial reference data only: every offer remains non-purchasable until
 * legal/tax readiness, supplier identity, invoice treatment, and publication
 * are separately approved. No checkout or entitlement activation is performed.
 */
export const RINOVYX_OFFER_CATALOG_VERSION = "2026-12-10.2" as const;

export type RinovyxOfferCode =
  | "free"
  | "base"
  | "professional"
  | "commercial"
  | "enterprise"
  | "special";

export interface RinovyxOffer {
  readonly code: RinovyxOfferCode;
  readonly nameFa: string;
  readonly nameEn: string;
  readonly minActiveProducts: number;
  readonly maxActiveProducts: number;
  /** Whole Toman, decimal-free string. Null means individually quoted. */
  readonly monthlyPriceToman: string | null;
  readonly billingPeriod: "monthly" | "contract";
  readonly publicationState: "draft";
  readonly purchasable: false;
  readonly trialDays: 0;
}

const draft = {
  publicationState: "draft",
  purchasable: false,
  trialDays: 0
} as const;

export const RINOVYX_OFFERS: readonly RinovyxOffer[] = Object.freeze([
  Object.freeze({
    ...draft,
    code: "free",
    nameFa: "رایگان",
    nameEn: "Free",
    minActiveProducts: 0,
    maxActiveProducts: 3,
    monthlyPriceToman: "0",
    billingPeriod: "monthly"
  }),
  Object.freeze({
    ...draft,
    code: "base",
    nameFa: "پایه",
    nameEn: "Base",
    minActiveProducts: 4,
    maxActiveProducts: 30,
    monthlyPriceToman: "448500",
    billingPeriod: "monthly"
  }),
  Object.freeze({
    ...draft,
    code: "professional",
    nameFa: "حرفه‌ای",
    nameEn: "Professional",
    minActiveProducts: 31,
    maxActiveProducts: 100,
    monthlyPriceToman: "1048500",
    billingPeriod: "monthly"
  }),
  Object.freeze({
    ...draft,
    code: "commercial",
    nameFa: "تجاری",
    nameEn: "Commercial",
    minActiveProducts: 101,
    maxActiveProducts: 300,
    monthlyPriceToman: "2235000",
    billingPeriod: "monthly"
  }),
  Object.freeze({
    ...draft,
    code: "enterprise",
    nameFa: "سازمانی",
    nameEn: "Enterprise",
    minActiveProducts: 301,
    maxActiveProducts: 1000,
    monthlyPriceToman: null,
    billingPeriod: "contract"
  }),
  Object.freeze({
    ...draft,
    code: "special",
    nameFa: "ویژه",
    nameEn: "Special",
    minActiveProducts: 1001,
    maxActiveProducts: Number.MAX_SAFE_INTEGER,
    monthlyPriceToman: null,
    billingPeriod: "contract"
  })
] satisfies readonly RinovyxOffer[]);

export function findRinovyxOfferForProductCount(
  activeProductCount: number
): RinovyxOffer | null {
  if (!Number.isSafeInteger(activeProductCount) ||
      activeProductCount < 0 || activeProductCount > Number.MAX_SAFE_INTEGER) {
    return null;
  }

  return RINOVYX_OFFERS.find((offer) =>
    activeProductCount >= offer.minActiveProducts &&
    activeProductCount <= offer.maxActiveProducts
  ) ?? null;
}

export function getRinovyxOffer(code: RinovyxOfferCode): RinovyxOffer {
  const offer = RINOVYX_OFFERS.find((candidate) => candidate.code === code);
  if (!offer) throw new Error("Unknown RINOVYX offer code");
  return offer;
}
