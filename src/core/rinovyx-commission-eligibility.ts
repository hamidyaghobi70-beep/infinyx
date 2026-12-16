export interface RinovyxCommissionOrderEligibilityInput {
  readonly status: "draft" | "confirmed" | "fulfilled" | "cancelled";
  readonly campaignId: string | null;
  readonly fulfilledAt: Date | string | null;
  readonly financialSnapshotId: string | null;
  readonly calculationVersion: string | null;
  readonly orderOrigin: string | null;
  readonly buyerReceivedAt: Date | string | null;
}

/**
 * Campaign attribution is intentionally not an eligibility condition.
 * Orders created from a seller's own audience must be treated the same as
 * orders attributed to a RINOVYX marketing campaign.
 */
export function isRinovyxCommissionOrderEligible(
  order: RinovyxCommissionOrderEligibilityInput
): boolean {
  // Buyer receipt confirmation is not a payment or commission prerequisite
  // in V1 direct settlement. The commission API separately requires the
  // seller's persisted, explicitly unverified direct-payment attestation.
  // Fulfilment and immutable financial provenance remain mandatory.
  return order.status === "fulfilled" &&
    order.fulfilledAt !== null &&
    order.financialSnapshotId !== null &&
    order.calculationVersion !== null;
}
