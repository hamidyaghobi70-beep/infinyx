import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const html = readFileSync(new URL("../../public/seller-room.html", import.meta.url), "utf8");
const navigation = readFileSync(
  new URL("../../public/rinovyx-seller-navigation.js", import.meta.url),
  "utf8"
);
const panelCss = readFileSync(new URL("../../public/rinovyx-seller-panel.css", import.meta.url), "utf8");

const sectionIds = [...html.matchAll(/<section\b[^>]*\bid=["']([^"']+)["']/g)]
  .map((match) => match[1]);
const navigationTargets = [...navigation.matchAll(/\["(#[-a-z0-9]+)"/g)]
  .map((match) => match[1].slice(1));

describe("RINOVYX seller navigation", () => {
  it("contains a navigation entry for every seller workspace section", () => {
    const dynamicSections = ["seller-review-management", "seller-account-settings"];
    for (const id of [...sectionIds, ...dynamicSections]) {
      expect(navigationTargets, `Missing navigation entry for #${id}`).toContain(id);
    }
  });

  it("does not define duplicate navigation destinations", () => {
    expect(new Set(navigationTargets).size).toBe(navigationTargets.length);
  });

  it("uses accessible decorative icons and replaces the menu with grouped navigation", () => {
    expect(navigation).toContain('icon.setAttribute("aria-hidden", "true")');
    expect(navigation).toContain('nav.replaceChildren(...navGroups)');
    expect(navigation).toContain('create("div", "seller-nav-group")');
  });

  it("keeps the expanded navigation scrollable on desktop and mobile", () => {
    expect(panelCss).toContain("max-height:calc(100vh - 180px)");
    expect(panelCss).toContain("max-height:calc(100dvh - 105px)");
    expect(panelCss).toContain("overflow-y:auto");
  });

  it("is valid JavaScript", () => {
    expect(() => new Function(navigation)).not.toThrow();
  });
});
