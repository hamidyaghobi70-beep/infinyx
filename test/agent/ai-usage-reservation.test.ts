import { describe, expect, it } from "vitest";
import {
  AiUsageReservationTransitionError,
  createAiUsageReservation,
  transitionAiUsageReservation
} from "../../src/agent/ai-usage-reservation.js";

const initial = () => createAiUsageReservation({
  reservationId: "reservation-1",
  tenantId: "tenant-1",
  operationClass: "marketing.draft",
  idempotencyKey: "tenant-1:marketing.draft:request-1",
  providerId: "provider-a",
  modelId: "model-a",
  pricingVersion: "2026-12-01",
  currencyCode: "IRR",
  reservedMaximumMinorUnits: 500n
});

describe("AI usage reservation state machine", () => {
  it("requires a reservation and dispatch authorization before dispatch", () => {
    const authorized = transitionAiUsageReservation(initial(), { type: "AUTHORIZE_DISPATCH" });
    expect(authorized.state).toBe("DISPATCH_AUTHORIZED");
    expect(transitionAiUsageReservation(authorized, { type: "MARK_DISPATCH_STARTED" }).state).toBe("DISPATCHED");
  });

  it("releases only when the request is known not to have been dispatched", () => {
    expect(transitionAiUsageReservation(initial(), { type: "CONFIRM_NOT_DISPATCHED" }))
      .toMatchObject({ state: "RELEASED", actualCostMinorUnits: 0n });
  });

  it("does not release an authorized reservation when dispatch outcome is ambiguous", () => {
    const authorized = transitionAiUsageReservation(initial(), { type: "AUTHORIZE_DISPATCH" });
    const unknown = transitionAiUsageReservation(authorized, { type: "PROVIDER_OUTCOME_UNKNOWN" });
    expect(unknown.state).toBe("UNKNOWN_OUTCOME");
    expect(unknown.reservedMaximumMinorUnits).toBe(500n);
    expect(() => transitionAiUsageReservation(authorized, { type: "CONFIRM_NOT_DISPATCHED" }))
      .toThrowError(AiUsageReservationTransitionError);
  });

  it("keeps the reservation unresolved after an ambiguous provider outcome", () => {
    const dispatched = transitionAiUsageReservation(
      transitionAiUsageReservation(initial(), { type: "AUTHORIZE_DISPATCH" }),
      { type: "MARK_DISPATCH_STARTED" }
    );
    const unknown = transitionAiUsageReservation(dispatched, { type: "PROVIDER_OUTCOME_UNKNOWN" });
    expect(unknown.state).toBe("UNKNOWN_OUTCOME");
    expect(unknown.reservedMaximumMinorUnits).toBe(500n);
    expect(transitionAiUsageReservation(unknown, { type: "REQUIRE_RECONCILIATION" }).state)
      .toBe("RECONCILIATION_REQUIRED");
  });

  it("settles only validated provider, model, pricing version and currency evidence", () => {
    const dispatched = transitionAiUsageReservation(
      transitionAiUsageReservation(initial(), { type: "AUTHORIZE_DISPATCH" }),
      { type: "MARK_DISPATCH_STARTED" }
    );
    expect(() => transitionAiUsageReservation(dispatched, {
      type: "SETTLE", providerId: "other", modelId: "model-a",
      pricingVersion: "2026-12-01", currencyCode: "IRR", actualCostMinorUnits: 100n
    })).toThrowError(AiUsageReservationTransitionError);
    expect(transitionAiUsageReservation(dispatched, {
      type: "SETTLE", providerId: "provider-a", modelId: "model-a",
      pricingVersion: "2026-12-01", currencyCode: "IRR", actualCostMinorUnits: 100n
    })).toMatchObject({ state: "SETTLED", actualCostMinorUnits: 100n });
  });

  it("does not silently settle an amount above the reserved maximum", () => {
    const dispatched = transitionAiUsageReservation(
      transitionAiUsageReservation(initial(), { type: "AUTHORIZE_DISPATCH" }),
      { type: "MARK_DISPATCH_STARTED" }
    );
    expect(transitionAiUsageReservation(dispatched, {
      type: "SETTLE", providerId: "provider-a", modelId: "model-a",
      pricingVersion: "2026-12-01", currencyCode: "IRR", actualCostMinorUnits: 501n
    })).toMatchObject({ state: "RECONCILIATION_REQUIRED", actualCostMinorUnits: 501n });
    const overage = transitionAiUsageReservation(dispatched, {
      type: "SETTLE", providerId: "provider-a", modelId: "model-a",
      pricingVersion: "2026-12-01", currencyCode: "IRR", actualCostMinorUnits: 501n
    });
    expect(() => transitionAiUsageReservation(overage, { type: "RECONCILE_NOT_BILLABLE" }))
      .toThrowError(AiUsageReservationTransitionError);
  });

  it("rejects invalid transitions and malformed reservations", () => {
    expect(() => transitionAiUsageReservation(initial(), { type: "MARK_DISPATCH_STARTED" }))
      .toThrowError(AiUsageReservationTransitionError);
    expect(() => createAiUsageReservation({
      reservationId: "", tenantId: "tenant-1", operationClass: "x",
      idempotencyKey: "k", providerId: "p", modelId: "m",
      pricingVersion: "v1", currencyCode: "IRR", reservedMaximumMinorUnits: 1n
    })).toThrowError(AiUsageReservationTransitionError);
    expect(() => createAiUsageReservation({
      reservationId: "reservation-2", tenantId: "tenant-1", operationClass: "x",
      idempotencyKey: "k2", providerId: "p", modelId: "m",
      pricingVersion: "v1", currencyCode: "IRR", reservedMaximumMinorUnits: 9_223_372_036_854_775_808n
    })).toThrowError(AiUsageReservationTransitionError);
  });

  it("does not mutate the previous reservation snapshot", () => {
    const before = initial();
    const after = transitionAiUsageReservation(before, { type: "AUTHORIZE_DISPATCH" });
    expect(before.state).toBe("RESERVED");
    expect(after.state).toBe("DISPATCH_AUTHORIZED");
    expect(Object.isFrozen(after)).toBe(true);
  });
});
