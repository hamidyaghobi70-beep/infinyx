import { describe, expect, it } from "vitest";
import { RinovyxLocalAgentOrchestrator } from "../../src/core/rinovyx-local-agent-orchestrator.js";

describe("RinovyxLocalAgentOrchestrator", () => {
  const orchestrator = new RinovyxLocalAgentOrchestrator();

  it("routes the single Smart Marketing Agent to the local marketing draft generator", async () => {
    const result = await orchestrator.run({
      agent: "marketing",
      context: {
        storeName: "فروشگاه نمونه",
        businessDescription: "فروش پوشاک",
        websiteUrl: null,
        productName: "مانتو",
        productDescription: "مانتو با پارچه نخی و دوخت روزمره",
        priceMinorUnits: "1250000",
        currencyCode: "IRR",
        channel: "instagram"
      }
    });
    expect(result).toMatchObject({
      agent: "RINOVYX Smart Marketing Agent",
      mode: "local_rules_no_external_ai"
    });
  });

  it("rejects legacy specialist-agent dispatch requests", async () => {
    await expect(orchestrator.run({
      agent: "sales",
      context: {}
    } as never)).rejects.toThrow("Only the RINOVYX Smart Marketing Agent is available.");
  });
});
