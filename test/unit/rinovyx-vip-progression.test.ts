import { describe, expect, it } from "vitest";
import {
  evaluateRinovyxVipProgress,
  type RinovyxVipEvidence,
  type RinovyxVipPolicy
} from "../../src/subscriptions/rinovyx-vip-progression.js";

const evidence: RinovyxVipEvidence = {
  daysSinceVerifiedActivation: 45,
  activePanelDays: 30,
  activeProducts: 20,
  profileCompletionPercent: 100,
  ordersHandled: 10,
  fulfilledOrders: 10,
  complianceStatus: "clear"
};

const policy: RinovyxVipPolicy = {
  version: "test-v1",
  levels: {
    vip1: {
      minimumDaysSinceActivation: 30,
      minimumActivePanelDays: 20,
      minimumActiveProducts: 5,
      minimumProfileCompletionPercent: 80,
      minimumOrdersHandled: 5,
      minimumFulfilledOrderRateBasisPoints: 9_000
    },
    vip2: {
      minimumDaysSinceActivation: 60,
      minimumActivePanelDays: 40,
      minimumActiveProducts: 15,
      minimumProfileCompletionPercent: 90,
      minimumOrdersHandled: 10,
      minimumFulfilledOrderRateBasisPoints: 9_500
    },
    vip3: {
      minimumDaysSinceActivation: 90,
      minimumActivePanelDays: 60,
      minimumActiveProducts: 25,
      minimumProfileCompletionPercent: 95,
      minimumOrdersHandled: 20,
      minimumFulfilledOrderRateBasisPoints: 9_700
    },
    vip4: {
      minimumDaysSinceActivation: 180,
      minimumActivePanelDays: 120,
      minimumActiveProducts: 40,
      minimumProfileCompletionPercent: 100,
      minimumOrdersHandled: 40,
      minimumFulfilledOrderRateBasisPoints: 9_800
    }
  }
};

describe("RINOVYX VIP progression review evaluator", () => {
  it("only recommends the immediate next level and requires human approval", () => {
    expect(evaluateRinovyxVipProgress({
      currentLevel: "base", evidence, policy
    })).toMatchObject({
      status: "eligible_for_review",
      currentLevel: "base",
      targetLevel: "vip1",
      policyVersion: "test-v1",
      requiresHumanApproval: true
    });
  });

  it("does not recommend promotion when compliance is under review", () => {
    expect(evaluateRinovyxVipProgress({
      currentLevel: "base",
      evidence: { ...evidence, complianceStatus: "review" },
      policy
    })).toMatchObject({
      status: "not_eligible",
      unmetRequirements: ["policy_compliance"]
    });
  });

  it("uses integer basis-point fulfilment rates and floors partial results", () => {
    expect(evaluateRinovyxVipProgress({
      currentLevel: "base",
      evidence: { ...evidence, ordersHandled: 3, fulfilledOrders: 2 },
      policy
    })).toMatchObject({
      status: "not_eligible",
      unmetRequirements: expect.arrayContaining(["order_handling", "fulfilment_reliability"])
    });
  });

  it("fails closed when trusted policy is absent or invalid", () => {
    expect(evaluateRinovyxVipProgress({
      currentLevel: "base", evidence, policy: null
    })).toEqual({ status: "policy_unconfigured", currentLevel: "base" });
    expect(evaluateRinovyxVipProgress({
      currentLevel: "base",
      evidence,
      policy: { ...policy, levels: { ...policy.levels, vip1: {
        ...policy.levels.vip1, minimumFulfilledOrderRateBasisPoints: 10_001
      } } }
    })).toEqual({ status: "policy_unconfigured", currentLevel: "base" });
  });

  it("does not evaluate further levels after VIP4", () => {
    expect(evaluateRinovyxVipProgress({
      currentLevel: "vip4", evidence, policy: null
    })).toEqual({ status: "at_maximum_level", currentLevel: "vip4" });
  });

  it("rejects impossible evidence instead of silently accepting it", () => {
    expect(() => evaluateRinovyxVipProgress({
      currentLevel: "base",
      evidence: { ...evidence, fulfilledOrders: 11 },
      policy
    })).toThrow(TypeError);
  });
});
