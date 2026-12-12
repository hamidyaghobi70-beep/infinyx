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
      "2143d86523bb7236f1c3f94ba375325cade1bdf27cc2cc492e263b7a0a7ab2aa"
    );
  });

  it("states the approved pre-discount commission basis and every revised v2 rate", () => {
    expect(RINOVYX_COMMISSION_POLICY_V2_TERMS).toContain("تخفیف فروشگاه، کد تخفیف یا کاهش قیمت تبلیغاتی فروشنده، مبلغ مبنای کمیسیون RINOVYX را کاهش نمی‌دهد");
    for (const rate of ["۱۱٫۹٪", "۱۰٫۹٪", "۸٫۹٪", "۸٫۵٪", "۷٫۵٪", "۷٪", "۵٫۹٪", "۶٫۵٪"]) {
      expect(RINOVYX_COMMISSION_POLICY_V2_TERMS).toContain(rate);
    }
  });
});
