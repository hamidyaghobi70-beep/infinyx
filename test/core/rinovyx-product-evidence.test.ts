import { describe, expect, it } from "vitest";
import { buildRinovyxProductEvidence, extractExplicitRinovyxSellerAttributes, normalizeRinovyxEvidenceText } from "../../src/core/rinovyx-product-evidence.js";

const now = "2026-12-15T00:00:00.000Z";

describe("RINOVYX product evidence", () => {
  it("normalizes Persian character variants, numerals and whitespace without changing stored values", () => {
    expect(normalizeRinovyxEvidenceText(" كفش ۱۲٣ يي ")).toBe("کفش 123 یی");
  });


  it("extracts only explicitly labeled product attributes and excludes commercial fields", () => {
    const facts = extractExplicitRinovyxSellerAttributes(
      "توضیح آزاد\\nجنس: کتان\\nسایز: M\\nقیمت: ۱۲۰۰۰۰ تومان\\nرنگ: آبی",
      "product:1:description", now
    );
    expect(facts.map(fact => fact.key)).toEqual(["جنس", "سایز", "رنگ"]);
    expect(facts.every(fact => fact.verification === "seller_declared")).toBe(true);
  });

  it("keeps seller claims separate from independently verified platform facts", () => {
    const record = buildRinovyxProductEvidence({
      tenantId: "tenant-a", productId: "product-a", category: "پوشاک", now,
      facts: [
        { key: "جنس", value: "کتان", source: "seller_attribute", sourceId: "seller:1", verification: "seller_declared", observedAt: now },
        { key: "سایز", value: "M", source: "platform_record", sourceId: "product:1", verification: "system_verified", observedAt: now },
        { key: "رنگ", value: "آبی", source: "seller_description", sourceId: "seller:2", verification: "seller_declared", observedAt: now }
      ]
    });
    expect(record.sellerClaims).toHaveLength(2);
    expect(record.verifiedFacts).toHaveLength(1);
    expect(record.readiness).toBe("ready");
    expect(record.tenantId).toBe("tenant-a");
  });

  it("blocks contradictory facts and records their provenance", () => {
    const record = buildRinovyxProductEvidence({
      tenantId: "tenant-a", productId: "product-a", category: "عمومی", now,
      facts: [
        { key: "رنگ", value: "آبی", source: "seller_attribute", sourceId: "a", verification: "seller_declared", observedAt: now },
        { key: "رنگ", value: "قرمز", source: "platform_record", sourceId: "b", verification: "system_verified", observedAt: now }
      ]
    });
    expect(record.readiness).toBe("blocked");
    expect(record.contradictions[0]?.sourceIds).toEqual(["a", "b"]);
    expect(record.blockedClaimKeys).toContain("رنگ یا مدل");
  });

  it("canonicalizes equivalent attribute names before detecting contradictions", () => {
    const record = buildRinovyxProductEvidence({
      tenantId: "tenant-a", productId: "product-a", category: "پوشاک", now,
      facts: [
        { key: "رنگ", value: "آبی", source: "seller_attribute", sourceId: "a", verification: "seller_declared", observedAt: now },
        { key: "رنگ یا مدل", value: "قرمز", source: "platform_record", sourceId: "b", verification: "system_verified", observedAt: now }
      ]
    });
    expect(record.readiness).toBe("blocked");
    expect(record.contradictions[0]?.key).toBe("رنگ یا مدل");
  });

  it("does not treat model-observed image details as verified facts", () => {
    const record = buildRinovyxProductEvidence({
      tenantId: "tenant-a", productId: "product-a", category: null, now,
      facts: [{ key: "رنگ", value: "آبی", source: "image_analysis", sourceId: "image:1", verification: "model_observed", observedAt: now }]
    });
    expect(record.verifiedFacts).toHaveLength(0);
    expect(record.facts[0]?.verification).toBe("model_observed");
    expect(() => buildRinovyxProductEvidence({
      tenantId: "tenant-a", productId: "product-a", category: null, now,
      facts: [{ key: "رنگ", value: "آبی", source: "image_analysis", sourceId: "image:2", verification: "system_verified", observedAt: now }]
    })).toThrow(/does not match its source/);
  });

  it("does not treat stale facts as evidence that satisfies category requirements", () => {
    const record = buildRinovyxProductEvidence({
      tenantId: "tenant-a", productId: "product-a", category: "خوراکی", now,
      facts: [
        { key: "ترکیبات", value: "آرد", source: "seller_attribute", sourceId: "a", verification: "seller_declared", observedAt: "2026-01-01T00:00:00.000Z", expiresAt: "2026-02-01T00:00:00.000Z" }
      ]
    });
    expect(record.readiness).toBe("needs_input");
    expect(record.missingRequirements).toContain("ترکیبات");
  });

  it("rejects seller-controlled evidence falsely labeled as independently verified", () => {
    expect(() => buildRinovyxProductEvidence({
      tenantId: "tenant-a", productId: "product-a", category: null, now,
      facts: [{ key: "جنس", value: "طلا", source: "seller_description", sourceId: "a", verification: "system_verified", observedAt: now }]
    })).toThrow(/does not match its source/);
  });

  it("rejects invalid tenant scope, timestamps and control characters", () => {
    expect(() => buildRinovyxProductEvidence({
      tenantId: "", productId: "product-a", category: null, now, facts: []
    })).toThrow(/Invalid tenant-scoped/);
    expect(() => buildRinovyxProductEvidence({
      tenantId: "tenant-a", productId: "product-a", category: null, now,
      facts: [{ key: "جنس", value: "آهن", source: "seller_attribute", sourceId: "a", verification: "seller_declared", observedAt: "bad-date" }]
    })).toThrow(/timestamps/);
  });
});
