/** Canonical marketing persona identifiers with legacy request aliases retained for compatibility. */
export type RinovyxCharacter = "hana" | "hamid" | "rina" | "ario";
export type RinovyxCanonicalPersona = "hana" | "hamid";

export function resolveRinovyxCanonicalPersona(character?: RinovyxCharacter | null): RinovyxCanonicalPersona {
  return character === "hamid" || character === "ario" ? "hamid" : "hana";
}

export function isRinovyxHamidPersona(character?: RinovyxCharacter | null): boolean {
  return resolveRinovyxCanonicalPersona(character) === "hamid";
}
