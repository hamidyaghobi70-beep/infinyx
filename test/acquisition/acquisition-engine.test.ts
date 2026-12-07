import { describe, expect, it } from "vitest";
import {
  CustomerAcquisitionEngine,
  DisabledInstagramDiscoveryPort,
  DisabledProspectAnalysisPort,
  DiscoveryProviderDisabledError,
  normalizeProspectText,
  scoreProspect,
  type DiscoveredProspect,
  type ProspectAnalysisPort,
  type ProspectDiscoveryPort,
  type StoreAcquisitionProfile
} from "../../src/acquisition/index.js";

const profile: StoreAcquisitionProfile = {
  tenantId: "tenant-a",
  locale: "fa",
  products: [{
    productId: "product-1",
    name: "کفش ورزشی",
    description: "کفش مخصوص دویدن و پیاده‌روی",
    keywords: ["کتانی", "ورزش"]
  }]
};

function prospect(overrides: Partial<DiscoveredProspect> = {}): DiscoveredProspect {
  return {
    sourceId: "ig-user-1",
    source: "instagram",
    profileUrl: "https://www.instagram.com/sample_shop/",
    displayName: "Sample Shop",
    publicBio: "فروشگاه کفش ورزشی",
    publicContent: "قیمت کفش ورزشی چنده؟ برای خرید و سفارش راهنمایی می‌خواهم.",
    language: "fa",
    observedAt: new Date().toISOString(),
    signals: [
      { kind: "buying_intent", strength: 2 },
      { kind: "product_question", strength: 2 }
    ],
    ...overrides
  };
}

describe("RINOVYX autonomous customer acquisition foundation", () => {
  it("normalizes Persian and Arabic character variants consistently", () => {
    expect(normalizeProspectText("كفش يى")).toBe("کفش یی");
  });

  it("qualifies recent prospects with product relevance and explicit buying intent", () => {
    const result = scoreProspect(profile, prospect());
    expect(result.disposition).toBe("qualified");
    expect(result.score).toBeGreaterThanOrEqual(70);
    expect(result.reasonCodes).toContain("PRODUCT_RELEVANCE");
    expect(result.reasonCodes).toContain("BUYING_INTENT_LANGUAGE");
  });

  it("discards prospects matching store exclusion terms", () => {
    const result = scoreProspect(
      { ...profile, excludedTerms: ["استخدام"] },
      prospect({ publicContent: "استخدام فروشنده کفش" })
    );
    expect(result).toEqual({
      score: 0,
      disposition: "discarded",
      reasonCodes: ["EXCLUDED_TERM"]
    });
  });

  it("bounds and combines AI assessment without allowing an out-of-range score", () => {
    const result = scoreProspect(profile, prospect(), 500, ["AI_PURCHASE_SIGNAL"]);
    expect(result.score).toBeLessThanOrEqual(100);
    expect(result.reasonCodes).toContain("AI_PURCHASE_SIGNAL");
  });

  it("deduplicates source IDs and rejects non-Instagram profile URLs", async () => {
    const duplicate = prospect({ displayName: "Duplicate" });
    const discovery: ProspectDiscoveryPort = {
      async discover() {
        return [
          prospect(),
          duplicate,
          prospect({ sourceId: "bad-url", profileUrl: "https://example.com/profile" })
        ];
      }
    };
    const analysis: ProspectAnalysisPort = {
      async assess() { return null; }
    };
    const result = await new CustomerAcquisitionEngine(discovery, analysis).run(profile);
    expect(result.status).toBe("completed");
    expect(result.discoveredCount).toBe(3);
    expect(result.rankedCount).toBe(1);
    expect(result.prospects[0]?.sourceId).toBe("ig-user-1");
  });

  it("returns a safe unavailable status when no approved Instagram provider is configured", async () => {
    const engine = new CustomerAcquisitionEngine(
      new DisabledInstagramDiscoveryPort(),
      new DisabledProspectAnalysisPort()
    );
    const result = await engine.run(profile);
    expect(result).toEqual({
      status: "source_unavailable",
      discoveredCount: 0,
      rankedCount: 0,
      prospects: []
    });
  });

  it("does not begin discovery when the caller has already cancelled", async () => {
    let calls = 0;
    const discovery: ProspectDiscoveryPort = {
      async discover() {
        calls += 1;
        return [];
      }
    };
    const controller = new AbortController();
    controller.abort();
    const result = await new CustomerAcquisitionEngine(
      discovery,
      new DisabledProspectAnalysisPort()
    ).run(profile, { signal: controller.signal });
    expect(result.status).toBe("cancelled");
    expect(calls).toBe(0);
  });

  it("preserves the typed disabled-provider error for direct adapter consumers", async () => {
    await expect(new DisabledInstagramDiscoveryPort().discover({
      profile,
      limit: 10,
      signal: new AbortController().signal,
      deadlineAt: Date.now() + 1000
    })).rejects.toBeInstanceOf(DiscoveryProviderDisabledError);
  });
});
