/**
 * RINOVYX seller growth progression.
 *
 * This module evaluates evidence for the next VIP review; it never promotes a
 * seller or grants Rina capabilities. Thresholds must come from trusted,
 * versioned server policy. No request/browser value may define policy.
 */
export const RINOVYX_VIP_LEVELS = ["base", "vip1", "vip2", "vip3", "vip4"] as const;
export type RinovyxVipLevel = typeof RINOVYX_VIP_LEVELS[number];
export type RinovyxVipTargetLevel = Exclude<RinovyxVipLevel, "base">;

export interface RinovyxVipEvidence {
  readonly daysSinceVerifiedActivation: number;
  readonly activePanelDays: number;
  readonly activeProducts: number;
  readonly profileCompletionPercent: number;
  readonly ordersHandled: number;
  readonly fulfilledOrders: number;
  readonly complianceStatus: "clear" | "review" | "blocked";
}

export interface RinovyxVipLevelThreshold {
  readonly minimumDaysSinceActivation: number;
  readonly minimumActivePanelDays: number;
  readonly minimumActiveProducts: number;
  readonly minimumProfileCompletionPercent: number;
  readonly minimumOrdersHandled: number;
  readonly minimumFulfilledOrderRateBasisPoints: number;
}

export interface RinovyxVipPolicy {
  readonly version: string;
  readonly levels: Readonly<Record<RinovyxVipTargetLevel, RinovyxVipLevelThreshold>>;
}

export type RinovyxVipProgressResult =
  | { readonly status: "policy_unconfigured"; readonly currentLevel: RinovyxVipLevel }
  | { readonly status: "at_maximum_level"; readonly currentLevel: "vip4" }
  | {
      readonly status: "not_eligible";
      readonly currentLevel: RinovyxVipLevel;
      readonly targetLevel: RinovyxVipTargetLevel;
      readonly policyVersion: string;
      readonly unmetRequirements: readonly string[];
    }
  | {
      readonly status: "eligible_for_review";
      readonly currentLevel: RinovyxVipLevel;
      readonly targetLevel: RinovyxVipTargetLevel;
      readonly policyVersion: string;
      readonly evidence: Readonly<RinovyxVipEvidence>;
      readonly requiresHumanApproval: true;
    };

const TARGET_LEVELS: readonly RinovyxVipTargetLevel[] = ["vip1", "vip2", "vip3", "vip4"];

function validCount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function validThreshold(value: RinovyxVipLevelThreshold): boolean {
  return validCount(value.minimumDaysSinceActivation) &&
    validCount(value.minimumActivePanelDays) &&
    validCount(value.minimumActiveProducts) &&
    Number.isFinite(value.minimumProfileCompletionPercent) &&
    value.minimumProfileCompletionPercent >= 0 &&
    value.minimumProfileCompletionPercent <= 100 &&
    validCount(value.minimumOrdersHandled) &&
    validCount(value.minimumFulfilledOrderRateBasisPoints) &&
    value.minimumFulfilledOrderRateBasisPoints <= 10_000;
}

function validEvidence(value: RinovyxVipEvidence): boolean {
  return validCount(value.daysSinceVerifiedActivation) &&
    validCount(value.activePanelDays) &&
    validCount(value.activeProducts) &&
    Number.isFinite(value.profileCompletionPercent) &&
    value.profileCompletionPercent >= 0 &&
    value.profileCompletionPercent <= 100 &&
    validCount(value.ordersHandled) &&
    validCount(value.fulfilledOrders) &&
    value.fulfilledOrders <= value.ordersHandled &&
    ["clear", "review", "blocked"].includes(value.complianceStatus);
}

/**
 * Returns the immediate next level only. Sales volume is intentionally not a
 * criterion: the decision uses responsible participation and service quality.
 */
export function evaluateRinovyxVipProgress(input: {
  readonly currentLevel: RinovyxVipLevel;
  readonly evidence: RinovyxVipEvidence;
  readonly policy: RinovyxVipPolicy | null;
}): RinovyxVipProgressResult {
  const { currentLevel, evidence, policy } = input;
  if (!RINOVYX_VIP_LEVELS.includes(currentLevel) || !validEvidence(evidence)) {
    throw new TypeError("RINOVYX VIP progression input is invalid.");
  }
  if (currentLevel === "vip4") return { status: "at_maximum_level", currentLevel };
  if (!policy || typeof policy.version !== "string" || policy.version.trim().length === 0) {
    return { status: "policy_unconfigured", currentLevel };
  }

  const currentIndex = RINOVYX_VIP_LEVELS.indexOf(currentLevel);
  const targetLevel = TARGET_LEVELS[currentIndex]!;
  const threshold = policy.levels?.[targetLevel];
  if (!threshold || !validThreshold(threshold)) {
    return { status: "policy_unconfigured", currentLevel };
  }

  const fulfilledRate = evidence.ordersHandled === 0
    ? 0
    : Math.floor((evidence.fulfilledOrders * 10_000) / evidence.ordersHandled);
  const unmet: string[] = [];
  if (evidence.daysSinceVerifiedActivation < threshold.minimumDaysSinceActivation) unmet.push("activation_age");
  if (evidence.activePanelDays < threshold.minimumActivePanelDays) unmet.push("panel_activity");
  if (evidence.activeProducts < threshold.minimumActiveProducts) unmet.push("active_catalogue");
  if (evidence.profileCompletionPercent < threshold.minimumProfileCompletionPercent) unmet.push("profile_completeness");
  if (evidence.ordersHandled < threshold.minimumOrdersHandled) unmet.push("order_handling");
  if (fulfilledRate < threshold.minimumFulfilledOrderRateBasisPoints) unmet.push("fulfilment_reliability");
  if (evidence.complianceStatus !== "clear") unmet.push("policy_compliance");

  if (unmet.length > 0) {
    return {
      status: "not_eligible", currentLevel, targetLevel,
      policyVersion: policy.version, unmetRequirements: unmet
    };
  }
  return {
    status: "eligible_for_review", currentLevel, targetLevel,
    policyVersion: policy.version, evidence: Object.freeze({ ...evidence }),
    requiresHumanApproval: true
  };
}
