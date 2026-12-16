import { describe, expect, it } from "vitest";
import { evaluateRinovyxLearningCandidate, validateRinovyxLearningEvidence, type RinovyxLearningEvidence } from "../../src/core/rinovyx-controlled-learning.js";

const now = "2026-12-15T00:00:00.000Z";
const evidence = (index: number): RinovyxLearningEvidence => ({
  feedbackId: "feedback-" + index, tenantId: "tenant-a", source: "seller_rating",
  purpose: "quality_evaluation", consentOrBasisRecorded: true, provenanceRef: "event:" + index,
  datasetVersion: "dataset-v1", collectedAt: now, containsDirectIdentifier: false,
  duplicate: false, poisoningSignal: false
});
const candidate = {
  candidateId: "candidate-1", tenantId: "tenant-a", baselineVersion: "baseline-v1", candidateVersion: "candidate-v2",
  frozenSuiteVersion: "suite-v1", evaluatedCases: 100, requiredCases: 100,
  baselineScore: 0.8, candidateScore: 0.84, criticalRegressions: 0,
  securityRegressions: 0, privacyRegressions: 0, reproducible: true
} as const;

describe("RINOVYX controlled learning", () => {
  it("rejects duplicates, poisoning, missing legal basis and direct identifiers", () => {
    const result = validateRinovyxLearningEvidence("tenant-a", [
      evidence(1), { ...evidence(2), poisoningSignal: true },
      { ...evidence(3), consentOrBasisRecorded: false },
      { ...evidence(4), provenanceRef: "person@example.com" },
      evidence(1)
    ], now);
    expect(result.accepted).toHaveLength(1);
    expect(result.rejected.map(item => item.reason)).toEqual([
      "possible_feedback_poisoning", "missing_purpose_or_basis",
      "direct_identifier_detected", "duplicate_feedback"
    ]);
  });

  it("rejects cross-tenant feedback at the evaluation boundary", () => {
    const result = validateRinovyxLearningEvidence("tenant-a", [
      evidence(1), { ...evidence(2), tenantId: "tenant-b" }
    ], now);
    expect(result.accepted).toHaveLength(1);
    expect(result.rejected[0]?.reason).toBe("cross_tenant_feedback");
  });

  it("requires sufficient qualified evidence and frozen-suite completion", () => {
    const result = evaluateRinovyxLearningCandidate(
      { ...candidate, evaluatedCases: 10 }, Array.from({ length: 10 }, (_, i) => evidence(i)), { now }
    );
    expect(result.status).toBe("rejected");
    expect(result.reasons).toContain("frozen_suite_incomplete");
  });

  it("blocks any critical, security or privacy regression", () => {
    const result = evaluateRinovyxLearningCandidate(
      { ...candidate, securityRegressions: 1 }, Array.from({ length: 30 }, (_, i) => evidence(i)), { now }
    );
    expect(result.status).toBe("rejected");
    expect(result.reasons).toContain("security_regression");
  });

  it("never promotes automatically even when every offline gate passes", () => {
    const result = evaluateRinovyxLearningCandidate(
      candidate, Array.from({ length: 30 }, (_, i) => evidence(i)), { now }
    );
    expect(result.status).toBe("eligible_for_owner_review");
    expect(result.autoPromotion).toBe(false);
    expect(result.requiresOwnerApproval).toBe(true);
  });
});