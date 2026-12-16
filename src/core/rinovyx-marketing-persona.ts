import type { RinovyxCharacterId } from "./rinovyx-character-contract.js";

/** Canonical identity contract for the single V1 Smart Marketing capability. */
export type RinovyxCharacter = RinovyxCharacterId | "hanieh" | "hana" | "ario";
export type RinovyxCanonicalPersona = Extract<RinovyxCharacterId, "haniyeh">;

/**
 * Marketing generation has one owner-facing persona: Haniyeh.
 * Historical selectors are accepted at the boundary but never select Hamid
 * or Rina as marketing personas; those remain separate companion/advisor profiles.
 */
export function resolveRinovyxCanonicalPersona(_character?: RinovyxCharacter | null): RinovyxCanonicalPersona {
  return "haniyeh";
}

/** @deprecated Hamid is a companion/advisor, not a marketing-generation persona. */
export function isRinovyxHamidPersona(_character?: RinovyxCharacter | null): false {
  return false;
}
