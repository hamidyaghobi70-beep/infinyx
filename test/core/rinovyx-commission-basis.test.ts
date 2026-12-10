import { describe, expect, it } from "vitest";
import { resolveRinovyxCommissionBasis } from "../../src/core/rinovyx-commission-basis.js";

const snapshot = {
  currencyCode: "IRR",
  merchandiseSubtotalMinorUnits: "120000",
  discountMinorUnits: "0",
  taxMinorUnits: "9000",
  shippingMinorUnits: "15000",
  otherChargeMinorUnits: "0"
};

describe("RINOVYX net-merchandise commission basis", () => {
  it("uses verified merchandise subtotal when no discount exists and excludes other charges", () => {
    expect(resolveRinovyxCommissionBasis(snapshot, 120000n, "IRR")).toEqual({
      kind: "ready",
      commissionableNetMinorUnits: 120000n
    });
  });

  it("fails closed when an order discount lacks item/category allocation", () => {
    expect(resolveRinovyxCommissionBasis({
      ...snapshot,
      discountMinorUnits: "10000"
    }, 120000n, "IRR")).toEqual({ kind: "discount_allocation_required" });
  });

  it("fails closed when item totals do not reconcile to the financial snapshot", () => {
    expect(resolveRinovyxCommissionBasis(snapshot, 119999n, "IRR"))
      .toEqual({ kind: "snapshot_mismatch" });
  });

  it("fails closed for missing, malformed, negative or overflowing financial evidence", () => {
    expect(resolveRinovyxCommissionBasis({
      ...snapshot,
      discountMinorUnits: ""
    }, 120000n, "IRR")).toEqual({ kind: "invalid_snapshot" });
    expect(resolveRinovyxCommissionBasis({
      ...snapshot,
      taxMinorUnits: "-1"
    }, 120000n, "IRR")).toEqual({ kind: "invalid_snapshot" });
    expect(resolveRinovyxCommissionBasis({
      ...snapshot,
      shippingMinorUnits: "9223372036854775808"
    }, 120000n, "IRR")).toEqual({ kind: "invalid_snapshot" });
  });

  it("rejects currency mismatch and discount greater than merchandise subtotal", () => {
    expect(resolveRinovyxCommissionBasis(snapshot, 120000n, "IRT"))
      .toEqual({ kind: "invalid_snapshot" });
    expect(resolveRinovyxCommissionBasis({
      ...snapshot,
      discountMinorUnits: "120001"
    }, 120000n, "IRR")).toEqual({ kind: "invalid_snapshot" });
  });
});
