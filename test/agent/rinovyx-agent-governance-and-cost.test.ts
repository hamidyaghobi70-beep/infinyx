import { describe, expect, it } from "vitest";
import {
  authorizeRinovyxAgentOperation,
  getRinovyxAgentPolicy,
  listRinovyxAgentPolicies
} from "../../src/agent/rinovyx-agent-catalog.js";
import {
  calculateAiMaximumReservationMinorUnits,
  calculateAiUsageCostMinorUnits,
  POSTGRES_BIGINT_MAX
} from "../../src/agent/ai-usage-cost.js";

describe("RINOVYX agent capability catalogue", () => {
  it("defines the central coordinator and six task-specialist agents", () => {
    expect(listRinovyxAgentPolicies().map(policy => policy.id)).toEqual([
      "coordinator", "marketing", "sales", "support", "finance", "analytics", "product"
    ]);
    expect(getRinovyxAgentPolicy("marketing").label).toBe("عامل بازاریابی هوشمند");
  });

  it("allows marketing drafts but never autonomous publication or messaging", () => {
    expect(authorizeRinovyxAgentOperation("marketing", "marketing.content_draft").allowed).toBe(true);
    expect(authorizeRinovyxAgentOperation("marketing", "campaign.publish").allowed).toBe(false);
    expect(authorizeRinovyxAgentOperation("marketing", "message.send").allowed).toBe(false);
  });

  it("keeps money movement and sensitive final decisions outside agent authority", () => {
    for (const operation of [
      "payout.execute", "refund.execute", "settlement.finalize",
      "commission_rate.change", "dispute.resolve"
    ] as const) {
      expect(authorizeRinovyxAgentOperation("finance", operation).allowed).toBe(false);
    }
  });

  it("marks financial reconciliation proposals for independent finance approval", () => {
    expect(authorizeRinovyxAgentOperation("finance", "finance.reconciliation.propose"))
      .toMatchObject({ allowed: true, approval: "independent_finance" });
  });

  it("denies capabilities not explicitly assigned to an agent", () => {
    expect(authorizeRinovyxAgentOperation("sales", "finance.ledger.read").allowed).toBe(false);
  });

  it("exposes deeply immutable policy data", () => {
    const policies = listRinovyxAgentPolicies();
    expect(Object.isFrozen(policies)).toBe(true);
    expect(Object.isFrozen(policies[0])).toBe(true);
    expect(Object.isFrozen(policies[0]?.allowedOperations)).toBe(true);
    expect(() => Reflect.apply(Array.prototype.push, policies[0]?.allowedOperations, ["payout.execute"])).toThrow();
  });
});

describe("exact AI usage cost arithmetic", () => {
  const price = { inputMinorUnitsPerMillion: 1_500_000n, outputMinorUnitsPerMillion: 3_000_000n };

  it("calculates input and output costs independently with ceiling rounding", () => {
    expect(calculateAiUsageCostMinorUnits({ inputTokens: 1n, outputTokens: 1n }, price)).toBe(5n);
  });

  it("calculates a maximum reservation from token ceilings", () => {
    expect(calculateAiMaximumReservationMinorUnits(2_000_000n, 500_000n, price)).toBe(4_500_000n);
  });

  it("returns zero for zero usage without inventing a minimum charge", () => {
    expect(calculateAiUsageCostMinorUnits(
      { inputTokens: 0n, outputTokens: 0n },
      { inputMinorUnitsPerMillion: 0n, outputMinorUnitsPerMillion: 0n }
    )).toBe(0n);
  });

  it("rejects negative, unsafe-type, and out-of-range values", () => {
    expect(() => calculateAiUsageCostMinorUnits(
      { inputTokens: -1n, outputTokens: 0n }, price
    )).toThrow(RangeError);
    expect(() => calculateAiUsageCostMinorUnits(
      { inputTokens: 0n, outputTokens: 0n },
      { inputMinorUnitsPerMillion: POSTGRES_BIGINT_MAX + 1n, outputMinorUnitsPerMillion: 0n }
    )).toThrow(RangeError);
  });

  it("rejects total-cost overflow before persistence", () => {
    expect(() => calculateAiUsageCostMinorUnits(
      { inputTokens: 1_000_000n, outputTokens: 1_000_000n },
      { inputMinorUnitsPerMillion: POSTGRES_BIGINT_MAX, outputMinorUnitsPerMillion: 1n }
    )).toThrow(RangeError);
  });
});
