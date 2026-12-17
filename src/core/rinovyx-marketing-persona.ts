import type { RinovyxCharacterId } from "./rinovyx-character-contract.js";

/** Canonical identity contract for the single V1 Smart Marketing capability. */
export type RinovyxCharacter = RinovyxCharacterId | "haniyeh" | "hana" | "ario";
export type RinovyxCanonicalPersona = Extract<RinovyxCharacterId, "rina">;

/**
 * Rina is the only owner-facing marketing persona in V1.
 * Historical selectors remain accepted at the boundary for compatibility,
 * but every marketing-generation request resolves to Rina. Hamid, Hana and
 * Hanieh remain deferred and cannot be selected as parallel V1 agents.
 */
export function resolveRinovyxCanonicalPersona(_character?: RinovyxCharacter | null): RinovyxCanonicalPersona {
  return "rina";
}

/** @deprecated Hamid is deferred and is not a V1 marketing-generation persona. */
export function isRinovyxHamidPersona(_character?: RinovyxCharacter | null): false {
  return false;
}
