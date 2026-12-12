import { describe, expect, it } from "vitest";
import { isValidRinovyxStorefrontSlug, resolveRinovyxStorefrontSlug } from "../../src/core/rinovyx-storefront-host.js";

describe("RINOVYX storefront subdomain resolver", () => {
  const base = "rinovyx.ir";

  it("resolves one valid store label and accepts an optional port", () => {
    expect(resolveRinovyxStorefrontSlug("atelier.rinovyx.ir", base)).toBe("atelier");
    expect(resolveRinovyxStorefrontSlug("atelier.rinovyx.ir:443", base)).toBe("atelier");
    expect(resolveRinovyxStorefrontSlug("ATELIER.RINOVYX.IR.", base)).toBe("atelier");
  });

  it("does not treat the apex or reserved platform hosts as a store", () => {
    for (const host of ["rinovyx.ir", "www.rinovyx.ir", "app.rinovyx.ir", "api.rinovyx.ir", "admin.rinovyx.ir"]) {
      expect(resolveRinovyxStorefrontSlug(host, base)).toBeNull();
    }
  });

  it("rejects nested, foreign, malformed and header-injection hosts", () => {
    for (const host of [
      "a.b.rinovyx.ir", "atelier.example.com", "-atelier.rinovyx.ir",
      "atelier-.rinovyx.ir", "atelier_.rinovyx.ir", "atelier.rinovyx.ir,evil.test",
      "atelier.rinovyx.ir/path", "user@atelier.rinovyx.ir"
    ]) expect(resolveRinovyxStorefrontSlug(host, base)).toBeNull();
  });

  it("validates tenant-owned slugs independently from host parsing", () => {
    expect(isValidRinovyxStorefrontSlug("my-shop")).toBe(true);
    expect(isValidRinovyxStorefrontSlug("ab")).toBe(true);
    expect(isValidRinovyxStorefrontSlug("www")).toBe(false);
    expect(isValidRinovyxStorefrontSlug("My-Shop")).toBe(false);
    expect(isValidRinovyxStorefrontSlug("a")).toBe(false);
  });
});
