import { describe, expect, it } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import { createRinovyxBusinessReadinessModules } from "../../src/core/rinovyx-business-readiness-modules.js";
import {
  createRinovyxMarketingAgentCapability,
  RinovyxMarketingAgentCapabilityUnavailableError
} from "../../src/core/rinovyx-marketing-agent-capability.js";

describe("RINOVYX Smart Marketing Agent readiness dependency", () => {
  it("fails Core initialization closed when the marketing schema is incomplete", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxMarketingAgentCapability();
    core.register({ id: "rinovyx-postgres-pool", version: "1.0.0" });
    const readinessPool = {
      async query(_sql: string, values?: readonly unknown[]) {
        return {
          rows: [{ present: values?.[0] !== "public.marketing_campaigns" }],
          rowCount: 1
        };
      }
    };
    for (const module of createRinovyxBusinessReadinessModules(readinessPool as never)) {
      core.register(module);
    }
    core.register(capability.module);

    await expect(core.initialize()).rejects.toThrow(
      "Required RINOVYX schema relation is missing: public.marketing_campaigns"
    );
    expect(core.state).toBe("failed");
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
      evidenceScope: {
        tenantId: "tenant-a",
        productId: "00000000-0000-4000-8000-000000000101",
        observedAt: "2026-12-17T00:00:00.000Z"
      }
    })).rejects.toBeInstanceOf(RinovyxMarketingAgentCapabilityUnavailableError);
  });
});
