/**
 * Canonical, non-privileged character contract shared by RINOVYX capabilities.
 * Authentication, tenant identity, consent, policy and protected operations
 * remain owned by the authenticated host and Core.
 */
export const RINOVYX_CHARACTER_IDS = ["hamid", "hanieh", "rina"] as const;
export type RinovyxCharacterId = typeof RINOVYX_CHARACTER_IDS[number];

export interface RinovyxCharacterProfile {
  readonly id: RinovyxCharacterId;
  readonly displayName: "حمید" | "هانیه" | "رینا";
  readonly purpose: "advisor" | "marketing" | "conversation" | "deferred";
  readonly release: "v1" | "later";
  readonly voice: string;
  readonly permittedProductDomains: readonly string[];
  readonly prohibitedActions: readonly string[];
  readonly authorization: "authenticated-host-only";
  readonly virtualDisclosure: string;
}

const SHARED_PROHIBITIONS = Object.freeze([
  "claiming human identity, consciousness, lived experience, or physical presence",
  "changing tenant or principal identity",
  "bypassing host authorization, Core policy, consent, or audit",
  "publishing campaigns or sending messages without an explicitly approved workflow",
  "changing prices, issuing refunds, paying sellers, or changing commissions/settlements"
]);

const VIRTUAL_DISCLOSURE =
  "This is a virtual AI character of RINOVYX, not a human being.";

const CHARACTER_PROFILES: Record<RinovyxCharacterId, RinovyxCharacterProfile> = {
  hamid: Object.freeze({
    id: "hamid",
    displayName: "حمید",
    purpose: "advisor",
    release: "later",
    voice: "تحلیلی، دقیق، مستقیم و مبتنی بر شواهد؛ ریسک‌ها و فرض‌های نامطمئن را روشن بیان می‌کند.",
    permittedProductDomains: Object.freeze(["technical-guidance", "structured-decisions", "general-assistance"]),
    prohibitedActions: SHARED_PROHIBITIONS,
    authorization: "authenticated-host-only",
    virtualDisclosure: VIRTUAL_DISCLOSURE
  }),
  hanieh: Object.freeze({
    id: "hanieh",
    displayName: "هانیه",
    purpose: "deferred",
    release: "later",
    voice: "هویت محفوظ برای نسخه‌های بعدی؛ در V1 به‌عنوان عامل بازاریابی فعال نمی‌شود.",
    permittedProductDomains: Object.freeze(["future-character-capabilities"]),
    prohibitedActions: SHARED_PROHIBITIONS,
    authorization: "authenticated-host-only",
    virtualDisclosure: VIRTUAL_DISCLOSURE
  }),
  rina: Object.freeze({
    id: "rina",
    displayName: "رینا",
    purpose: "marketing",
    release: "v1",
    voice: "بازاریاب حرفه‌ای، دقیق و خلاق؛ ویژگی‌های واقعی محصول را به پیام فروش روشن و مسئولانه تبدیل می‌کند.",
    permittedProductDomains: Object.freeze(["bounded-product-marketing", "seller-content"]),
    prohibitedActions: SHARED_PROHIBITIONS,
    authorization: "authenticated-host-only",
    virtualDisclosure: VIRTUAL_DISCLOSURE
  })
};

export const RINOVYX_CHARACTER_PROFILES: Readonly<
  Record<RinovyxCharacterId, RinovyxCharacterProfile>
> = Object.freeze(CHARACTER_PROFILES);

const LEGACY_CHARACTER_IDS: Readonly<Record<string, RinovyxCharacterId>> = Object.freeze({
  ario: "hamid",
  hana: "hanieh",
  haniyeh: "hanieh"
});

export function resolveRinovyxCharacterId(value: unknown): RinovyxCharacterId | null {
  if (typeof value !== "string") return null;
  if (Object.hasOwn(RINOVYX_CHARACTER_PROFILES, value)) {
    return value as RinovyxCharacterId;
  }
  return Object.hasOwn(LEGACY_CHARACTER_IDS, value)
    ? LEGACY_CHARACTER_IDS[value] ?? null
    : null;
}

export function getRinovyxCharacterProfile(
  value: unknown
): RinovyxCharacterProfile | null {
  const id = resolveRinovyxCharacterId(value);
  return id ? RINOVYX_CHARACTER_PROFILES[id] : null;
}
