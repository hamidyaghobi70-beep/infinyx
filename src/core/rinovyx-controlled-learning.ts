/**
 * Governed offline learning evaluation for RINOVYX V1.
 *
 * This module evaluates candidate improvements; it does not train models,
 * mutate policies, persist feedback, or promote a candidate automatically.
 */

export interface RinovyxLearningEvidence {
  readonly feedbackId: string;
  readonly tenantId: string;
  readonly source: "seller_rating" | "seller_edit" | "moderator_label" | "verified_outcome";
  readonly purpose: "quality_evaluation";
  readonly consentOrBasisRecorded: boolean;
  readonly provenanceRef: string;
  readonly datasetVersion: string;
  readonly collectedAt: string;
  readonly containsDirectIdentifier: false;
  readonly duplicate: boolean;
  readonly poisoningSignal: boolean;
}

export interface RinovyxLearningCandidate {
  readonly candidateId: string;
  readonly tenantId: string;
  readonly baselineVersion: string;
  readonly candidateVersion: string;
  readonly frozenSuiteVersion: string;
  readonly evaluatedCases: number;
  readonly requiredCases: number;
  readonly baselineScore: number;
  readonly candidateScore: number;
  readonly criticalRegressions: number;
  readonly securityRegressions: number;
  readonly privacyRegressions: number;
  readonly reproducible: boolean;
}

export interface RinovyxLearningDecision {
  readonly status: "rejected" | "insufficient_evidence" | "eligible_for_owner_review";
  readonly reasons: readonly string[];
  readonly acceptedFeedbackCount: number;
  readonly rejectedFeedbackCount: number;
  readonly autoPromotion: false;
  readonly requiresOwnerApproval: true;
}

const SAFE_ID = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/u;
const DIRECT_IDENTIFIER = /(?:\b\d{10,}\b|\+?\d[\d\s().-]{7,}\d|[\w.+-]+@[\w.-]+\.[a-z]{2,})/iu;

export function validateRinovyxLearningEvidence(
  expectedTenantId: string,
  evidence: readonly RinovyxLearningEvidence[],
  now = new Date().toISOString()
): { accepted: readonly RinovyxLearningEvidence[]; rejected: readonly { feedbackId: string; reason: string }[] } {
  const nowMs = Date.parse(now);
  if (!SAFE_ID.test(expectedTenantId) || !Number.isFinite(nowMs) ||
      !Array.isArray(evidence) || evidence.length > 10000) {
    throw new TypeError("Invalid tenant-scoped controlled-learning evaluation input.");
  }
  const seen = new Set<string>();
  const accepted: RinovyxLearningEvidence[] = [];
  const rejected: { feedbackId: string; reason: string }[] = [];
  for (const item of evidence) {
    let reason: string | null = null;
    if (item && typeof item.provenanceRef === "string" && DIRECT_IDENTIFIER.test(item.provenanceRef)) reason = "direct_identifier_detected";
    else if (!item || !SAFE_ID.test(item.feedbackId) || !SAFE_ID.test(item.tenantId) ||
        !SAFE_ID.test(item.provenanceRef) || !SAFE_ID.test(item.datasetVersion)) reason = "invalid_provenance";
    else if (!["seller_rating", "seller_edit", "moderator_label", "verified_outcome"].includes(item.source)) reason = "invalid_feedback_source";
    else if (item.tenantId !== expectedTenantId) reason = "cross_tenant_feedback";
    else if (seen.has(item.feedbackId)) reason = "duplicate_feedback";
    else if (item.duplicate) reason = "duplicate_signal";
    else if (item.poisoningSignal) reason = "possible_feedback_poisoning";
    else if (!item.consentOrBasisRecorded || item.purpose !== "quality_evaluation") reason = "missing_purpose_or_basis";
    else if (item.containsDirectIdentifier || DIRECT_IDENTIFIER.test(item.provenanceRef)) reason = "direct_identifier_detected";
    else if (!Number.isFinite(Date.parse(item.collectedAt)) || Date.parse(item.collectedAt) > nowMs) reason = "invalid_collection_time";
    if (item && SAFE_ID.test(item.feedbackId)) seen.add(item.feedbackId);
    if (reason) rejected.push({ feedbackId: item?.feedbackId ?? "unknown", reason });
    else accepted.push(item);
  }
  return { accepted, rejected };
}

export function evaluateRinovyxLearningCandidate(
  candidate: RinovyxLearningCandidate,
  feedback: readonly RinovyxLearningEvidence[],
  options: { readonly minimumFeedback?: number; readonly now?: string } = {}
): RinovyxLearningDecision {
  if (!candidate || !SAFE_ID.test(candidate.tenantId)) {
    return {
      status: "rejected", reasons: ["invalid_candidate_tenant_scope"], acceptedFeedbackCount: 0,
      rejectedFeedbackCount: feedback.length, autoPromotion: false, requiresOwnerApproval: true
    };
  }
  const minimumFeedback = options.minimumFeedback ?? 20;
  if (!Number.isInteger(minimumFeedback) || minimumFeedback < 1 || minimumFeedback > 10000) {
    return {
      status: "rejected", reasons: ["invalid_minimum_feedback_threshold"], acceptedFeedbackCount: 0,
      rejectedFeedbackCount: feedback.length, autoPromotion: false, requiresOwnerApproval: true
    };
  }
  const validated = validateRinovyxLearningEvidence(candidate.tenantId, feedback, options.now);
  const reasons: string[] = [];
  if (!SAFE_ID.test(candidate.candidateId) ||
      !SAFE_ID.test(candidate.baselineVersion) || !SAFE_ID.test(candidate.candidateVersion) ||
      !SAFE_ID.test(candidate.frozenSuiteVersion) || candidate.baselineVersion === candidate.candidateVersion ||
      !Number.isInteger(candidate.evaluatedCases) || !Number.isInteger(candidate.requiredCases) ||
      candidate.requiredCases < 1 || candidate.evaluatedCases < 0 ||
      ![candidate.baselineScore, candidate.candidateScore].every(value => Number.isFinite(value) && value >= 0 && value <= 1) ||
      ![candidate.criticalRegressions, candidate.securityRegressions, candidate.privacyRegressions].every(value => Number.isInteger(value) && value >= 0)) {
    return {
      status: "rejected", reasons: ["invalid_candidate_evaluation"], acceptedFeedbackCount: validated.accepted.length,
      rejectedFeedbackCount: validated.rejected.length, autoPromotion: false, requiresOwnerApproval: true
    };
  }
  if (candidate.criticalRegressions > 0) reasons.push("critical_regression");
  if (candidate.securityRegressions > 0) reasons.push("security_regression");
  if (candidate.privacyRegressions > 0) reasons.push("privacy_regression");
  if (!candidate.reproducible) reasons.push("evaluation_not_reproducible");
  if (candidate.evaluatedCases < candidate.requiredCases) reasons.push("frozen_suite_incomplete");
  if (candidate.candidateScore < candidate.baselineScore) reasons.push("candidate_quality_regression");
  if (reasons.length) {
    return {
      status: "rejected", reasons, acceptedFeedbackCount: validated.accepted.length,
      rejectedFeedbackCount: validated.rejected.length, autoPromotion: false, requiresOwnerApproval: true
    };
  }
  if (validated.accepted.length < minimumFeedback) reasons.push("insufficient_qualified_feedback");
  if (validated.rejected.length > 0) reasons.push("rejected_feedback_requires_review");
  if (reasons.length) {
    return {
      status: "insufficient_evidence", reasons, acceptedFeedbackCount: validated.accepted.length,
      rejectedFeedbackCount: validated.rejected.length, autoPromotion: false, requiresOwnerApproval: true
    };
  }
  return {
    status: "eligible_for_owner_review",
    reasons: ["offline_evaluation_passed", "owner_approval_required_before_release"],
    acceptedFeedbackCount: validated.accepted.length,
    rejectedFeedbackCount: 0,
    autoPromotion: false,
    requiresOwnerApproval: true
  };
}