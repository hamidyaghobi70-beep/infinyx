import { describe, expect, it } from "vitest";
import { createRinovyxAcquisitionFollowUpPlan } from "../../src/core/rinovyx-acquisition-follow-up-agent.js";

describe("RINOVYX customer recovery agent in the local lab", () => {
  it("prioritizes an inactive customer and prepares a seller-reviewed recovery task", () => {
    const result = createRinovyxAcquisitionFollowUpPlan({
      customerName: "مشتری آزمایشگاهی",
      recordType: "customer",
      source: "instagram",
      createdAt: "2026-11-15T08:00:00.000Z",
      now: "2026-12-15T10:00:00.000Z",
      openFollowUpCount: 0,
      lastCompletedFollowUpAt: "2026-12-10T00:00:00.000Z",
      hasOrder: false
    });

    expect(result).toMatchObject({
      capability: "recovery",
      mode: "local_rules_no_external_ai",
      customerName: "مشتری آزمایشگاهی",
      priority: "high",
      suggestedTaskTitle: "بازگرداندن مشتری غیرفعال",
      sellerApprovalRequired: true,
      taskCreated: false,
      messageSent: false
    });
    expect(result.reason).toContain("مشتری ثبت‌شده");
    expect(result.recommendedAction).toContain("تأیید فروشنده");
    expect(Date.parse(result.suggestedDueAt) - Date.parse("2026-12-15T10:00:00.000Z"))
      .toBe(8 * 60 * 60 * 1000);
  });

  it("does not create duplicate recovery work when an open follow-up already exists", () => {
    const result = createRinovyxAcquisitionFollowUpPlan({
      customerName: "مشتری دارای پیگیری",
      recordType: "customer",
      source: "website",
      createdAt: "2026-11-15T08:00:00.000Z",
      now: "2026-12-15T10:00:00.000Z",
      openFollowUpCount: 1,
      lastCompletedFollowUpAt: "2026-12-10T00:00:00.000Z",
      hasOrder: false
    });

    expect(result.priority).toBe("low");
    expect(result.reason).toContain("پیگیری باز");
    expect(result.sellerApprovalRequired).toBe(true);
    expect(result.taskCreated).toBe(false);
    expect(result.messageSent).toBe(false);
  });

  it("keeps post-purchase follow-up separate from inactive-customer recovery", () => {
    const result = createRinovyxAcquisitionFollowUpPlan({
      customerName: "مشتری خریدار",
      recordType: "customer",
      source: "referral",
      createdAt: "2026-11-15T08:00:00.000Z",
      now: "2026-12-15T10:00:00.000Z",
      openFollowUpCount: 0,
      lastCompletedFollowUpAt: "2026-12-10T00:00:00.000Z",
      hasOrder: true
    });

    expect(result.priority).toBe("low");
    expect(result.suggestedTaskTitle).toBe("پیگیری رضایت پس از خرید");
    expect(result.taskCreated).toBe(false);
    expect(result.messageSent).toBe(false);
  });

  it("rejects impossible calendar dates and invalid clock fields", () => {
    const base = {
      customerName: "مشتری آزمایشگاهی",
      recordType: "customer" as const,
      source: "website" as const,
      now: "2026-03-01T10:00:00.000Z",
      openFollowUpCount: 0,
      lastCompletedFollowUpAt: null,
      hasOrder: false
    };
    expect(() => createRinovyxAcquisitionFollowUpPlan({
      ...base,
      createdAt: "2026-02-30T08:00:00.000Z"
    })).toThrow("real calendar date-times");
    expect(() => createRinovyxAcquisitionFollowUpPlan({
      ...base,
      createdAt: "2026-02-28T25:00:00.000Z"
    })).toThrow("real calendar date-times");
  });

  it("accepts a valid leap-day timestamp", () => {
    const result = createRinovyxAcquisitionFollowUpPlan({
      customerName: "مشتری سال کبیسه",
      recordType: "customer",
      source: "website",
      createdAt: "2024-02-29T08:00:00.000Z",
      now: "2024-03-01T10:00:00.000Z",
      openFollowUpCount: 0,
      lastCompletedFollowUpAt: null,
      hasOrder: false
    });
    expect(result.capability).toBe("recovery");
  });
});
