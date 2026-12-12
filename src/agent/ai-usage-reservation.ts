import { POSTGRES_BIGINT_MAX } from "./ai-usage-cost.js";

/**
 * Deterministic lifecycle for one AI usage reservation.
 *
 * This is a pure domain state machine. It is not durable storage and must be
 * persisted transactionally before any provider dispatch is permitted.
 */
export type AiUsageReservationState =
  | "RESERVED"
  | "DISPATCH_AUTHORIZED"
  | "DISPATCHED"
  | "SETTLED"
  | "RELEASED"
  | "UNKNOWN_OUTCOME"
  | "RECONCILIATION_REQUIRED";

export interface AiUsageReservation {
  readonly reservationId: string;
  readonly tenantId: string;
  readonly operationClass: string;
  readonly idempotencyKey: string;
  readonly providerId: string;
  readonly modelId: string;
  readonly pricingVersion: string;
  readonly currencyCode: string;
  readonly reservedMaximumMinorUnits: bigint;
  readonly state: AiUsageReservationState;
  readonly actualCostMinorUnits: bigint | null;
}

export type AiUsageReservationEvent =
  | { readonly type: "AUTHORIZE_DISPATCH" }
  | { readonly type: "MARK_DISPATCH_STARTED" }
  | { readonly type: "CONFIRM_NOT_DISPATCHED" }
  | { readonly type: "PROVIDER_OUTCOME_UNKNOWN" }
  | {
      readonly type: "SETTLE";
      readonly providerId: string;
      readonly modelId: string;
      readonly pricingVersion: string;
      readonly currencyCode: string;
      readonly actualCostMinorUnits: bigint;
    }
  | { readonly type: "REQUIRE_RECONCILIATION" }
  | { readonly type: "RECONCILE_NOT_BILLABLE" };

export class AiUsageReservationTransitionError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "AiUsageReservationTransitionError";
  }
}

function nonEmpty(value: string): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

export function createAiUsageReservation(
  input: Omit<AiUsageReservation, "state" | "actualCostMinorUnits">
): AiUsageReservation {
  const requiredFields = [
    ["reservationId", input.reservationId],
    ["tenantId", input.tenantId],
    ["operationClass", input.operationClass],
    ["idempotencyKey", input.idempotencyKey],
    ["providerId", input.providerId],
    ["modelId", input.modelId],
    ["pricingVersion", input.pricingVersion],
    ["currencyCode", input.currencyCode]
  ] as const;
  for (const [name, value] of requiredFields) {
    if (!nonEmpty(value)) throw new AiUsageReservationTransitionError(`INVALID_${name.toUpperCase()}`);
  }
  if (!/^[A-Z]{3}$/.test(input.currencyCode)) {
    throw new AiUsageReservationTransitionError("INVALID_CURRENCY");
  }
  if (typeof input.reservedMaximumMinorUnits !== "bigint" ||
      input.reservedMaximumMinorUnits < 0n ||
      input.reservedMaximumMinorUnits > POSTGRES_BIGINT_MAX) {
    throw new AiUsageReservationTransitionError("INVALID_RESERVED_AMOUNT");
  }
  return Object.freeze({ ...input, state: "RESERVED", actualCostMinorUnits: null });
}

export function transitionAiUsageReservation(
  current: AiUsageReservation,
  event: AiUsageReservationEvent
): AiUsageReservation {
  const next = (state: AiUsageReservationState, actualCostMinorUnits = current.actualCostMinorUnits) =>
    Object.freeze({ ...current, state, actualCostMinorUnits });

  switch (event.type) {
    case "AUTHORIZE_DISPATCH":
      if (current.state !== "RESERVED") break;
      return next("DISPATCH_AUTHORIZED");
    case "MARK_DISPATCH_STARTED":
      if (current.state !== "DISPATCH_AUTHORIZED") break;
      return next("DISPATCHED");
    case "CONFIRM_NOT_DISPATCHED":
      if (current.state !== "RESERVED") break;
      return next("RELEASED", 0n);
    case "PROVIDER_OUTCOME_UNKNOWN":
      if (current.state !== "DISPATCHED" && current.state !== "DISPATCH_AUTHORIZED") break;
      return next("UNKNOWN_OUTCOME");
    case "SETTLE":
      if (current.state !== "DISPATCHED" && current.state !== "UNKNOWN_OUTCOME" &&
          current.state !== "RECONCILIATION_REQUIRED") break;
      if (event.providerId !== current.providerId || event.modelId !== current.modelId ||
          event.pricingVersion !== current.pricingVersion ||
          event.currencyCode !== current.currencyCode) {
        throw new AiUsageReservationTransitionError("PROVIDER_EVIDENCE_MISMATCH");
      }
      if (typeof event.actualCostMinorUnits !== "bigint" || event.actualCostMinorUnits < 0n) {
        throw new AiUsageReservationTransitionError("INVALID_ACTUAL_COST");
      }
      if (event.actualCostMinorUnits > POSTGRES_BIGINT_MAX) {
        throw new AiUsageReservationTransitionError("ACTUAL_COST_OUT_OF_RANGE");
      }
      if (event.actualCostMinorUnits > current.reservedMaximumMinorUnits) {
        // Preserve provider evidence while refusing to silently exceed the budget.
        return next("RECONCILIATION_REQUIRED", event.actualCostMinorUnits);
      }
      return next("SETTLED", event.actualCostMinorUnits);
    case "REQUIRE_RECONCILIATION":
      if (current.state !== "UNKNOWN_OUTCOME") break;
      return next("RECONCILIATION_REQUIRED");
    case "RECONCILE_NOT_BILLABLE":
      if (current.state !== "RECONCILIATION_REQUIRED" || current.actualCostMinorUnits !== null) break;
      return next("RELEASED", 0n);
  }
  throw new AiUsageReservationTransitionError("INVALID_STATE_TRANSITION");
}
