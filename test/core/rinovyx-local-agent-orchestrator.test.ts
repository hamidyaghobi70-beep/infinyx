import { describe, expect, it } from "vitest";
import { RinovyxLocalAgentOrchestrator } from "../../src/core/rinovyx-local-agent-orchestrator.js";

describe("RinovyxLocalAgentOrchestrator", () => {
  const orchestrator = new RinovyxLocalAgentOrchestrator();

  it("routes marketing requests to the local marketing planner", () => {
    const result = orchestrator.run({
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
      agent: "RINOVYX AI Marketing Agent",
      mode: "local_rules_no_external_ai"
    });
  });

  it("routes sales requests to a seller-reviewed reply draft", () => {
    const result = orchestrator.run({
      agent: "sales",
      context: {
        storeName: "فروشگاه نمونه",
        productName: "مانتو",
        productDescription: "پارچه نخی",
        priceLabel: "1250000 IRR",
        customerMessage: "قیمت چنده؟",
        tone: "professional"
      }
    });
    expect(result).toMatchObject({
      agent: "RINOVYX Sales Assistant",
      customerIntent: "price",
      sellerReviewRequired: true,
      externalMessageSent: false
    });
  });

  it("computes deterministic funnel metrics without floating-point money", () => {
    const result = orchestrator.run({
      agent: "analytics",
      metrics: {
        leads: "100",
        customers: "25",
        orders: "10",
        revenueMinorUnits: "125005",
        currencyCode: "IRR"
      }
    });
    expect(result).toMatchObject({
      agent: "RINOVYX Analytics Agent",
      metrics: {
        leadToCustomerBasisPoints: 2500,
        customerToOrderBasisPoints: 4000,
        averageOrderValueMinorUnits: "12500"
      }
    });
  });

  it("rejects invalid or contradictory analytics input", () => {
    expect(() => orchestrator.run({
      agent: "analytics",
      metrics: {
        leads: "2",
        customers: "3",
        orders: "1",
        revenueMinorUnits: "10",
        currencyCode: "IRR"
      }
    })).toThrow("Customers cannot exceed attributed leads.");
  });

  it("returns null rates when denominators are zero", () => {
    const result = orchestrator.run({
      agent: "analytics",
      metrics: {
        leads: "0",
        customers: "0",
        orders: "0",
        revenueMinorUnits: "0",
        currencyCode: "IRR"
      }
    });
    expect(result).toMatchObject({
      metrics: {
        leadToCustomerBasisPoints: null,
        customerToOrderBasisPoints: null,
        averageOrderValueMinorUnits: null
      }
    });
  });
});
