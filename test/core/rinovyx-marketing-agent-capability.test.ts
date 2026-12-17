import { describe, expect, it } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import { createRinovyxBusinessReadinessModules } from "../../src/core/rinovyx-business-readiness-modules.js";
import {
  createRinovyxMarketingAgentCapability,
  RinovyxMarketingAgentCapabilityUnavailableError
} from "../../src/core/rinovyx-marketing-agent-capability.js";

describe("RINOVYX Core Smart Marketing Agent capability", () => {
  it("is admitted only while the dependent Core lifecycle is running and keeps Haniyeh canonical", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxMarketingAgentCapability();
    core.register({ id: "rinovyx-postgres-pool", version: "1.0.0" });
    const readinessPool = {
      async query() {
        return { rows: [{ present: true }], rowCount: 1 };
      }
    };
    for (const module of createRinovyxBusinessReadinessModules(readinessPool as never)) {
      core.register(module);
    }
    core.register(capability.module);

    const input = {
      context: {
        storeName: "فروشگاه آزمایشی",
        businessDescription: null,
        websiteUrl: null,
        productName: "محصول دست‌ساز",
        productDescription: "ساخته‌شده با دقت",
        productCategory: "دکوراسیون و صنایع دستی",
        priceMinorUnits: "125000",
        currencyCode: "IRR",
        channel: "instagram" as const,
        character: "hamid" as const
      },
      usageGuard: { async reserve() { return null; } },
      evidenceScope: {
        tenantId: "tenant-a",
        productId: "00000000-0000-4000-8000-000000000101",
        observedAt: "2026-12-17T00:00:00.000Z"
      }
    };

    await expect(capability.port.executeDraft(input))
      .rejects.toBeInstanceOf(RinovyxMarketingAgentCapabilityUnavailableError);

    await core.initialize();
    await core.start();
    const draft = await capability.port.executeDraft(input);
    expect(draft.character).toBe("hanieh");
    expect(draft.characterName).toBe("هانیه");
    expect(draft.agent).toBe("RINOVYX Smart Marketing Agent");

    await core.stop();
    await expect(capability.port.executeDraft(input))
      .rejects.toBeInstanceOf(RinovyxMarketingAgentCapabilityUnavailableError);
  });
});
