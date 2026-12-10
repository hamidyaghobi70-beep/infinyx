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

  it("creates a seller-approved acquisition follow-up recommendation without side effects", () => {
    const result = orchestrator.run({
      agent: "acquisition_follow_up",
      context: {
        customerName: "مشتری نمونه",
        recordType: "lead",
        source: "instagram",
        createdAt: "2026-12-09T08:00:00Z",
        now: "2026-12-09T10:00:00Z",
        openFollowUpCount: 0,
        lastCompletedFollowUpAt: null,
        hasOrder: false
      }
    });
    expect(result).toMatchObject({
      agent: "RINOVYX Acquisition & Follow-up Agent",
      priority: "high",
      sellerApprovalRequired: true,
      taskCreated: false,
      messageSent: false
    });
    expect(result.suggestedDueAt).toBe("2026-12-09T14:00:00.000Z");
  });

  it("avoids duplicate follow-up when an open task already exists", () => {
    const result = orchestrator.run({
      agent: "acquisition_follow_up",
      context: {
        customerName: "مشتری نمونه",
        recordType: "lead",
        source: "website",
        createdAt: "2026-12-01T08:00:00Z",
        now: "2026-12-09T10:00:00Z",
        openFollowUpCount: 1,
        lastCompletedFollowUpAt: null,
        hasOrder: false
      }
    });
    expect(result.priority).toBe("low");
    expect(result.reason).toContain("پیگیری باز");
    expect(result.taskCreated).toBe(false);
  });

  it("rejects inconsistent acquisition timestamps", () => {
    expect(() => orchestrator.run({
      agent: "acquisition_follow_up",
      context: {
        customerName: "مشتری نمونه",
        recordType: "lead",
        source: "manual",
        createdAt: "2026-12-10T08:00:00Z",
        now: "2026-12-09T10:00:00Z",
        openFollowUpCount: 0,
        lastCompletedFollowUpAt: null,
        hasOrder: false
      }
    })).toThrow("Acquisition follow-up timestamps are inconsistent.");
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
