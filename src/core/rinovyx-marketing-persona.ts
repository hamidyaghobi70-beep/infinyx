/** Canonical identity for the single V1 Smart Marketing Agent. */
export type RinovyxCharacter = "hanieh" | "hana" | "hamid" | "rina" | "ario";
export type RinovyxCanonicalPersona = "hanieh";

/**
 * Marketing generation has one owner-facing persona: Haniyeh.
 * Historical selectors are accepted at the boundary but never select Hana or Hamid
 * as marketing agents; those are separate RINOVYX companion roles.
 */
export function resolveRinovyxCanonicalPersona(_character?: RinovyxCharacter | null): RinovyxCanonicalPersona {
  return "hanieh";
}

/** @deprecated Hamid is a companion/advisor, not a marketing-generation persona. */
export function isRinovyxHamidPersona(_character?: RinovyxCharacter | null): false {
  return false;
}
