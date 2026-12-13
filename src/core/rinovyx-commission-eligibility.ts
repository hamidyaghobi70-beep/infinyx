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
  // Buyer delivery confirmation is not buyer payment evidence. The
  // commission API separately requires a buyer-submitted payment-evidence
  // record before assessment. Fulfilment and immutable financial provenance
  // remain mandatory here.
  return order.status === "fulfilled" &&
    order.fulfilledAt !== null &&
    order.financialSnapshotId !== null &&
    order.calculationVersion !== null;
}
