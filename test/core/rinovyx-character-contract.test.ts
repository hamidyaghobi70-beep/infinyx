import { describe, expect, it } from "vitest";
import { isRinovyxHamidPersona, resolveRinovyxCanonicalPersona } from "../../src/core/rinovyx-marketing-persona.js";
import { RINOVYX_RINA_MARKETING_AGENT } from "../../src/core/rinovyx-rina-marketing-agent.js";
import { RINOVYX_HANIEH_MARKETING_AGENT } from "../../src/core/rinovyx-hanieh-marketing-agent.js";
import {
  RINOVYX_CHARACTER_IDS,
  RINOVYX_CHARACTER_PROFILES,
  getRinovyxCharacterProfile,
  resolveRinovyxCharacterId
} from "../../src/core/rinovyx-character-contract.js";

describe("RINOVYX canonical character contract", () => {
  it("defines exactly the three approved canonical identities", () => {
    expect(RINOVYX_CHARACTER_IDS).toEqual(["hamid", "hanieh", "rina"]);
    expect(Object.keys(RINOVYX_CHARACTER_PROFILES).sort()).toEqual(["hamid", "hanieh", "rina"]);
  });

  it("resolves historical selectors without making them canonical identities", () => {
    expect(resolveRinovyxCharacterId("ario")).toBe("hamid");
    expect(resolveRinovyxCharacterId("hana")).toBe("hanieh");
    expect(resolveRinovyxCharacterId("haniyeh")).toBe("hanieh");
    expect(resolveRinovyxCharacterId("hamid")).toBe("hamid");
    expect(resolveRinovyxCharacterId("hanieh")).toBe("hanieh");
    expect(resolveRinovyxCharacterId("rina")).toBe("rina");
    expect(resolveRinovyxCharacterId("unknown")).toBeNull();
    expect(resolveRinovyxCharacterId("__proto__")).toBeNull();
    expect(resolveRinovyxCharacterId("constructor")).toBeNull();
    expect(resolveRinovyxCharacterId({ id: "rina" })).toBeNull();
  });

  it("freezes the registry, profiles, and nested profile collections", () => {
    expect(Object.isFrozen(RINOVYX_CHARACTER_PROFILES)).toBe(true);
    for (const profile of Object.values(RINOVYX_CHARACTER_PROFILES)) {
      expect(Object.isFrozen(profile)).toBe(true);
      expect(Object.isFrozen(profile.permittedProductDomains)).toBe(true);
      expect(Object.isFrozen(profile.prohibitedActions)).toBe(true);
    }
  });

  it("keeps character selection separate from authorization", () => {
    for (const profile of Object.values(RINOVYX_CHARACTER_PROFILES)) {
      expect(profile.authorization).toBe("authenticated-host-only");
      expect(profile.prohibitedActions).toContain("changing tenant or principal identity");
      expect(profile.prohibitedActions).toContain("bypassing host authorization, Core policy, consent, or audit");
      expect(profile.virtualDisclosure).toContain("virtual AI character");
    }
  });

  it("activates only Rina as the V1 marketing persona and defers the other identities", () => {
    expect(RINOVYX_CHARACTER_PROFILES.rina.purpose).toBe("marketing");
    expect(RINOVYX_CHARACTER_PROFILES.rina.release).toBe("v1");
    expect(RINOVYX_CHARACTER_PROFILES.hamid.purpose).toBe("advisor");
    expect(RINOVYX_CHARACTER_PROFILES.hamid.release).toBe("later");
    expect(RINOVYX_CHARACTER_PROFILES.hanieh.purpose).toBe("deferred");
    expect(RINOVYX_CHARACTER_PROFILES.hanieh.release).toBe("later");
  });

  it("does not grant external or financial side effects to any character", () => {
    for (const profile of Object.values(RINOVYX_CHARACTER_PROFILES)) {
      expect(profile.prohibitedActions).toContain("publishing campaigns or sending messages without an explicitly approved workflow");
      expect(profile.prohibitedActions).toContain("changing prices, issuing refunds, paying sellers, or changing commissions/settlements");
    }
  });

  it("does not expose a parallel Hamid marketing persona in V1", () => {
    for (const selector of ["hamid", "ario", "rina", "hanieh", "hana", "haniyeh"] as const) {
      expect(isRinovyxHamidPersona(selector)).toBe(false);
    }
  });

  it("keeps all historical marketing selectors on the single Rina persona", () => {
    for (const selector of ["hamid", "hanieh", "rina", "ario", "hana", "haniyeh"] as const) {
      expect(resolveRinovyxCanonicalPersona(selector)).toBe("rina");
    }
  });

  it("keeps the historical Haniyeh module as a compatibility alias to the one Rina agent", () => {
    expect(RINOVYX_HANIEH_MARKETING_AGENT).toBe(RINOVYX_RINA_MARKETING_AGENT);
    expect(RINOVYX_HANIEH_MARKETING_AGENT.id).toBe("rina");
    expect(RINOVYX_HANIEH_MARKETING_AGENT.displayName).toBe("رینا");
  });

  it("returns null for an unsupported profile lookup", () => {
    expect(getRinovyxCharacterProfile("unknown")).toBeNull();
  });
});
