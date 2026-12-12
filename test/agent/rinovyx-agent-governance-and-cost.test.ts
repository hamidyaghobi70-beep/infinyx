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

describe("RINOVYX single-agent capability catalogue", () => {
  it("exposes exactly one centrally operated Smart Marketing Agent", () => {
    expect(listRinovyxAgentPolicies().map(policy => policy.id)).toEqual(["marketing"]);
    expect(getRinovyxAgentPolicy("marketing").label).toBe("عامل بازاریابی هوشمند");
  });

  it("allows marketing preparation but not publication, messaging or delegation", () => {
    expect(authorizeRinovyxAgentOperation("marketing", "marketing.plan").allowed).toBe(false);
    expect(authorizeRinovyxAgentOperation("marketing", "marketing.content_draft").allowed).toBe(true);
    expect(authorizeRinovyxAgentOperation("marketing", "marketing.performance.read").allowed).toBe(true);
    for (const operation of ["campaign.publish", "message.send", "workflow.delegate"] as const) {
      expect(authorizeRinovyxAgentOperation("marketing", operation).allowed).toBe(false);
    }
  });

  it("grants analysis, recovery and seller-reviewed reply drafting to the same agent", () => {
    for (const operation of [
      "customer.read", "customer.reply_draft", "customer.follow_up.suggest",
      "analytics.report.read", "marketing.performance.read"
    ] as const) {
      expect(authorizeRinovyxAgentOperation("marketing", operation).allowed).toBe(true);
    }
    for (const operation of ["order.read", "finance.ledger.read",
      "finance.reconciliation.propose", "product.propose_update"] as const) {
      expect(authorizeRinovyxAgentOperation("marketing", operation).allowed).toBe(false);
    }
  });

  it("keeps money movement and final commercial decisions outside agent authority", () => {
    for (const operation of [
      "payout.execute", "refund.execute", "settlement.finalize",
      "commission_rate.change", "dispute.resolve", "price.change"
    ] as const) {
      expect(authorizeRinovyxAgentOperation("marketing", operation).allowed).toBe(false);
    }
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
