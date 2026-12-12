import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  RINOVYX_COMMISSION_POLICY_V2_TERMS,
  RINOVYX_COMMISSION_POLICY_V2_TERMS_DIGEST,
  RINOVYX_COMMISSION_POLICY_V2_VERSION
} from "../../src/core/rinovyx-commission-terms.js";

describe("RINOVYX commission policy v2 canonical terms", () => {
  it("binds the seller-facing text to its exact SHA-256 fingerprint", () => {
    expect(RINOVYX_COMMISSION_POLICY_V2_VERSION).toBe("pilot-2026-12-v2");
    expect(RINOVYX_COMMISSION_POLICY_V2_TERMS_DIGEST).toBe(
      createHash("sha256").update(RINOVYX_COMMISSION_POLICY_V2_TERMS, "utf8").digest("hex")
    );
    expect(RINOVYX_COMMISSION_POLICY_V2_TERMS_DIGEST).toBe(
      "d148cfb549a80f772512194a69021277faae62202b5be10ef5290da3408e71c4"
    );
  });

  it("states the approved pre-discount commission basis and all v2 rates", () => {
    expect(RINOVYX_COMMISSION_POLICY_V2_TERMS).toContain("تخفیف فروشگاه، کد تخفیف یا کاهش قیمت تبلیغاتی فروشنده، مبلغ مبنای کمیسیون RINOVYX را کاهش نمی‌دهد");
    for (const rate of ["۱۰٫۸٪", "۸٫۸٪", "۶٫۸٪", "۴٫۸٪", "۷٫۸٪", "۵٫۸٪"]) {
      expect(RINOVYX_COMMISSION_POLICY_V2_TERMS).toContain(rate);
    }
  });
});
