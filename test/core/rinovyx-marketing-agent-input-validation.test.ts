import { describe, expect, it } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import { createRinovyxBusinessReadinessModules } from "../../src/core/rinovyx-business-readiness-modules.js";
import { createRinovyxMarketingAgentCapability } from "../../src/core/rinovyx-marketing-agent-capability.js";

describe("RINOVYX Smart Marketing Agent capability input boundary", () => {
  it("rejects an unsupported seller objective before content generation", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxMarketingAgentCapability();
    core.register({ id: "rinovyx-postgres-pool", version: "1.0.0" });
    const readinessPool = {
      async query() { return { rows: [{ present: true }], rowCount: 1 }; }
    };
    for (const module of createRinovyxBusinessReadinessModules(readinessPool as never)) {
      core.register(module);
    }
    core.register(capability.module);
    await core.initialize();
    await core.start();

    await expect(capability.port.executeDraft({
      context: {
        storeName: "فروشگاه آزمایشی",
        businessDescription: null,
        websiteUrl: null,
        productName: "محصول",
        productDescription: null,
        priceMinorUnits: "1000",
        currencyCode: "IRR",
        channel: "instagram"
      },
      usageGuard: { async reserve() { return null; } },
      sellerGoal: "maximize_revenue_now" as never,
      evidenceScope: {
        tenantId: "tenant-a",
        productId: "00000000-0000-4000-8000-000000000101",
        observedAt: "2026-12-17T00:00:00.000Z"
      }
    })).rejects.toThrow("Smart Marketing Agent operation did not complete.");

    await core.stop();
  });
});
