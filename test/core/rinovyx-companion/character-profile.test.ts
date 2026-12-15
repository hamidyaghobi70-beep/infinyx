import { describe, expect, it } from "vitest";
import {
  getRinovyxCompanionCharacter,
  RINOVYX_COMPANION_CHARACTERS
} from "../../../src/core/rinovyx-companion/character-profile.js";

describe("RINOVYX companion personas", () => {
  it("defines Hana as the digital host and product guide", () => {
    const hana = getRinovyxCompanionCharacter("hana");
    expect(hana.displayName).toBe("هانا");
    expect(hana.systemInstruction).toContain("میزبان و راهنمای دیجیتال");
    expect(hana.systemInstruction).toContain("Never pretend to be a human employee");
  });

  it("keeps all registered character IDs and profiles aligned", () => {
    expect(Object.keys(RINOVYX_COMPANION_CHARACTERS).sort()).toEqual(["ario", "hana", "rina"]);
  });
});
