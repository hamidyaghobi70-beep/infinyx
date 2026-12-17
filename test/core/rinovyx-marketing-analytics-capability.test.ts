import { describe, expect, it } from "vitest";
import { CoreEngine } from "../../src/core/core-engine.js";
import {
  createRinovyxMarketingAnalyticsCapability,
  RinovyxMarketingAnalyticsCapabilityUnavailableError
} from "../../src/core/rinovyx-marketing-analytics-capability.js";

describe("RINOVYX Core marketing analytics capability", () => {
  it("admits deterministic analysis only while the dependent Core lifecycle is running", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxMarketingAnalyticsCapability();
    core.register({ id: "rinovyx-marketing-growth", version: "1.0.0" });
    core.register(capability.module);

    const metrics = {
      leads: "12",
      customers: "3",
      orders: "2",
      revenueMinorUnits: "4500000",
      currencyCode: "IRR"
    };

    expect(() => capability.port.analyze(metrics))
      .toThrow(RinovyxMarketingAnalyticsCapabilityUnavailableError);

    await core.initialize();
    await core.start();
    expect(capability.port.analyze(metrics)).toMatchObject({
      agent: "RINOVYX Smart Marketing Agent",
      capability: "analysis",
      mode: "local_rules_no_external_ai",
      metrics: {
        leadToCustomerBasisPoints: 2500,
        customerToOrderBasisPoints: 6666,
        averageOrderValueMinorUnits: "2250000"
      }
    });

    await core.stop();
    expect(() => capability.port.analyze(metrics))
      .toThrow(RinovyxMarketingAnalyticsCapabilityUnavailableError);
  });

  it("rejects malformed or internally inconsistent aggregates", async () => {
    const core = new CoreEngine();
    const capability = createRinovyxMarketingAnalyticsCapability();
    core.register({ id: "rinovyx-marketing-growth", version: "1.0.0" });
    core.register(capability.module);
    await core.initialize();
    await core.start();

    expect(() => capability.port.analyze({
      leads: "03", customers: "1", orders: "0", revenueMinorUnits: "0", currencyCode: "IRR"
    })).toThrow(TypeError);
    expect(() => capability.port.analyze({
      leads: "2", customers: "3", orders: "0", revenueMinorUnits: "0", currencyCode: "IRR"
    })).toThrow(RangeError);
  });
});
