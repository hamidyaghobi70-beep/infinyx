import type {
  PersistedDraftOrderIdentity,
  PersistedOrderItemEvidence,
  TrustedOrderCalculationContext,
  TrustedOrderDiscountEvidence,
  TrustedPayableComponentEvidence
} from "./rinovyx-order-financial-input-adapter.js";
import type {
  ComponentEvidenceEvaluation,
  DiscountPolicyEvaluation
} from "./rinovyx-order-financial-evidence-ports.js";

export interface OrderFinancialEvidenceMappingInput {
  readonly order: PersistedDraftOrderIdentity;
  readonly items: readonly PersistedOrderItemEvidence[];
  readonly discountEvaluation: DiscountPolicyEvaluation;
  readonly componentEvaluation: ComponentEvidenceEvaluation;
  readonly calculationVersion: string;
  readonly discountStackingPolicyVersion: string;
}

export interface MappedOrderFinancialEvidence {
  readonly calculationContext: TrustedOrderCalculationContext;
  readonly provenance: {
    readonly discountEvaluationPolicyVersion: string;
    readonly discountEvaluationEvidenceRef: string;
    readonly componentEvidenceSourceVersion: string;
  };
}

export class OrderFinancialEvidenceMappingError extends Error {
  constructor(
    readonly code:
      | "discount_evidence_unavailable"
      | "discount_evidence_conflicted"
      | "component_evidence_incomplete"
      | "component_evidence_conflicted"
      | "invalid_evidence_envelope",
    message: string
  ) {
    super(message);
    this.name = "OrderFinancialEvidenceMappingError";
  }
}

function requireNonBlank(value: string, field: string): void {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new OrderFinancialEvidenceMappingError(
      "invalid_evidence_envelope",
      `Missing or invalid ${field}.`
    );
  }
}

/**
 * Converts successful, tenant-scoped evidence evaluations into the trusted
 * calculation context. Missing or conflicting source results fail closed;
 * they are never translated into empty/zero financial values.
 *
 * This mapper is pure. It does not open transactions, load evidence, persist
 * calculations, or establish that a caller is authenticated.
 */
export function mapOrderFinancialEvidenceToCalculationContext(
  input: OrderFinancialEvidenceMappingInput
): MappedOrderFinancialEvidence {
  const { order, discountEvaluation, componentEvaluation } = input;

  if (!order.tenantId || !order.orderId || order.status !== "draft") {
    throw new OrderFinancialEvidenceMappingError(
      "invalid_evidence_envelope",
      "A tenant-scoped draft order is required."
    );
  }

  requireNonBlank(input.calculationVersion, "calculation version");
  requireNonBlank(input.discountStackingPolicyVersion, "discount stacking policy version");

  let discounts: readonly TrustedOrderDiscountEvidence[];
  let discountEvaluationPolicyVersion: string;
  let discountEvaluationEvidenceRef: string;

  switch (discountEvaluation.status) {
    case "evaluated_none":
      requireNonBlank(discountEvaluation.policyVersion, "discount evaluation policy version");
      requireNonBlank(discountEvaluation.evidenceRef, "discount evaluation evidence reference");
      discounts = [];
      discountEvaluationPolicyVersion = discountEvaluation.policyVersion;
      discountEvaluationEvidenceRef = discountEvaluation.evidenceRef;
      break;
    case "evaluated_with_discounts":
      requireNonBlank(discountEvaluation.policyVersion, "discount evaluation policy version");
      requireNonBlank(discountEvaluation.evidenceRef, "discount evaluation evidence reference");
      if (!Array.isArray(discountEvaluation.discounts) || discountEvaluation.discounts.length === 0) {
        throw new OrderFinancialEvidenceMappingError(
          "invalid_evidence_envelope",
          "An evaluated-with-discounts result must contain at least one discount."
        );
      }
      discounts = discountEvaluation.discounts.map(discount => ({
        ...discount,
        tenantId: order.tenantId,
        orderId: order.orderId
      }));
      discountEvaluationPolicyVersion = discountEvaluation.policyVersion;
      discountEvaluationEvidenceRef = discountEvaluation.evidenceRef;
      break;
    case "unavailable":
      throw new OrderFinancialEvidenceMappingError(
        "discount_evidence_unavailable",
        `Discount evaluation unavailable: ${discountEvaluation.reasonCode}`
      );
    case "conflicted":
      throw new OrderFinancialEvidenceMappingError(
        "discount_evidence_conflicted",
        `Discount evidence conflicted: ${discountEvaluation.reasonCode}`
      );
    default: {
      const exhaustive: never = discountEvaluation;
      throw new OrderFinancialEvidenceMappingError(
        "invalid_evidence_envelope",
        `Unsupported discount evaluation: ${String(exhaustive)}`
      );
    }
  }

  let components: readonly TrustedPayableComponentEvidence[];
  let componentEvidenceSourceVersion: string;

  switch (componentEvaluation.status) {
    case "complete": {
      requireNonBlank(componentEvaluation.sourceVersion, "component evidence source version");
      if (!Array.isArray(componentEvaluation.components) || componentEvaluation.components.length === 0) {
        throw new OrderFinancialEvidenceMappingError(
          "invalid_evidence_envelope",
          "Complete component evidence must include explicit component states."
        );
      }
      const requiredKinds = ["tax", "shipping", "other"] as const;
      for (const kind of requiredKinds) {
        if (!componentEvaluation.components.some(component => component.kind === kind)) {
          throw new OrderFinancialEvidenceMappingError(
            "invalid_evidence_envelope",
            `Complete component evidence is missing the explicit ${kind} state.`
          );
        }
      }
      components = componentEvaluation.components.map(component => ({
        ...component,
        tenantId: order.tenantId,
        orderId: order.orderId
      }));
      componentEvidenceSourceVersion = componentEvaluation.sourceVersion;
      break;
    }
    case "incomplete":
      throw new OrderFinancialEvidenceMappingError(
        "component_evidence_incomplete",
        `Payable component evidence incomplete: ${componentEvaluation.reasonCode}`
      );
    case "conflicted":
      throw new OrderFinancialEvidenceMappingError(
        "component_evidence_conflicted",
        `Payable component evidence conflicted: ${componentEvaluation.reasonCode}`
      );
    default: {
      const exhaustive: never = componentEvaluation;
      throw new OrderFinancialEvidenceMappingError(
        "invalid_evidence_envelope",
        `Unsupported component evaluation: ${String(exhaustive)}`
      );
    }
  }

  return {
    calculationContext: {
      order,
      items: input.items,
      discounts,
      components,
      calculationVersion: input.calculationVersion,
      discountStackingPolicyVersion: input.discountStackingPolicyVersion
    },
    provenance: {
      discountEvaluationPolicyVersion,
      discountEvaluationEvidenceRef,
      componentEvidenceSourceVersion
    }
  };
}
