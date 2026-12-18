import { describe, expect, it } from "vitest";
import {
  evaluateRinovyxVipProgress,
  type RinovyxVipEvidence,
  type RinovyxVipPolicy
} from "../../src/subscriptions/rinovyx-vip-progression.js";

const evidence: RinovyxVipEvidence = {
  daysSinceVerifiedActivation: 60,
  activePanelDays: 20,
  activeProducts: 12,
  profileCompletionPercent: 100,
  ordersHandled: 10,
  fulfilledOrders: 10,
  complianceStatus: "clear"
};

const policy: RinovyxVipPolicy = {
  version: "pilot-policy-test-v1",
  levels: {
    vip1: {
      minimumDaysSinceActivation: 30,
      minimumActivePanelDays: 10,
      minimumActiveProducts: 5,
      minimumProfileCompletionPercent: 80,
      minimumOrdersHandled: 2,
      minimumFulfilledOrderRateBasisPoints: 8_000
    },
    vip2: {
      minimumDaysSinceActivation: 60,
      minimumActivePanelDays: 20,
      minimumActiveProducts: 10,
      minimumProfileCompletionPercent: 90,
      minimumOrdersHandled: 5,
      minimumFulfilledOrderRateBasisPoints: 9_000
    },
    vip3: {
      minimumDaysSinceActivation: 120,
      minimumActivePanelDays: 35,
      minimumActiveProducts: 15,
      minimumProfileCompletionPercent: 95,
      minimumOrdersHandled: 10,
      minimumFulfilledOrderRateBasisPoints: 9_500
    },
    vip4: {
      minimumDaysSinceActivation: 180,
      minimumActivePanelDays: 50,
      minimumActiveProducts: 20,
      minimumProfileCompletionPercent: 100,
      minimumOrdersHandled: 20,
      minimumFulfilledOrderRateBasisPoints: 9_800
    }
  }
};

describe("RINOVYX VIP progression policy", () => {
  it("fails closed when no trusted policy is configured", () => {
    expect(evaluateRinovyxVipProgress({ currentLevel: "base", evidence, policy: null }))
      .toEqual({ status: "policy_unconfigured", currentLevel: "base" });
  });

  it("evaluates only the immediate next level", () => {
    const result = evaluateRinovyxVipProgress({ currentLevel: "base", evidence, policy });
    expect(result.status).toBe("eligible_for_review");
    if (result.status === "eligible_for_review") expect(result.targetLevel).toBe("vip1");
  });

  it("never automatically promotes or grants capabilities", () => {
    const result = evaluateRinovyxVipProgress({ currentLevel: "base", evidence, policy });
    expect(result.status).toBe("eligible_for_review");
    if (result.status === "eligible_for_review") expect(result.requiresHumanApproval).toBe(true);
  });

  it("does not use sales volume as a progression criterion", () => {
    const lowOrderEvidence = { ...evidence, ordersHandled: 0, fulfilledOrders: 0 };
    const relaxedPolicy: RinovyxVipPolicy = {
      ...policy,
      levels: {
        ...policy.levels,
        vip1: { ...policy.levels.vip1, minimumOrdersHandled: 0, minimumFulfilledOrderRateBasisPoints: 0 }
      }
    };
    expect(evaluateRinovyxVipProgress({ currentLevel: "base", evidence: lowOrderEvidence, policy: relaxedPolicy }).status)
      .toBe("eligible_for_review");
  });

  it("reports objective gaps and blocks non-clear compliance", () => {
    const result = evaluateRinovyxVipProgress({
      currentLevel: "base",
      evidence: { ...evidence, activeProducts: 1, complianceStatus: "review" },
      policy
    });
    expect(result.status).toBe("not_eligible");
    if (result.status === "not_eligible") {
      expect(result.unmetRequirements).toContain("active_catalogue");
      expect(result.unmetRequirements).toContain("policy_compliance");
    }
  });

  it("evaluates only the immediate next level even when evidence exceeds later-tier requirements", () => {
    const result = evaluateRinovyxVipProgress({ currentLevel: "vip1", evidence, policy });
    expect(result.status).toBe("eligible_for_review");
    if (result.status === "eligible_for_review") expect(result.targetLevel).toBe("vip2");
  });

  it("rejects impossible or malformed evidence", () => {
    expect(() => evaluateRinovyxVipProgress({
      currentLevel: "base",
      evidence: { ...evidence, fulfilledOrders: 11 },
      policy
    })).toThrow(/invalid/);
  });

  it("keeps VIP4 as the terminal level", () => {
    expect(evaluateRinovyxVipProgress({ currentLevel: "vip4", evidence, policy }))
      .toEqual({ status: "at_maximum_level", currentLevel: "vip4" });
  });
});
