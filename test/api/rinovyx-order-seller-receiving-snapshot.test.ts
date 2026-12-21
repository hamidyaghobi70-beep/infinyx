import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  new URL("../../src/api/rinovyx-order-router.ts", import.meta.url),
  "utf8"
);

describe("RINOVYX seller receiving snapshot acceptance boundary", () => {
  it("locks the current seller settings and requires a configured receiving method", () => {
    expect(source).toContain("FROM public.rinovyx_seller_receiving_details");
    expect(source).toContain("FOR SHARE");
    expect(source).toContain('return "seller_receiving_details_required" as const');
  });

  it("freezes the receiving instructions in the same transaction before order confirmation", () => {
    const snapshotInsert = source.indexOf(
      "INSERT INTO public.rinovyx_order_seller_receiving_snapshots"
    );
    const transition = source.indexOf(
      'orderStateTransitionCapability.transitionOrder(tx, principal, orderId, "confirm")'
    );
    expect(snapshotInsert).toBeGreaterThan(-1);
    expect(transition).toBeGreaterThan(-1);
    expect(snapshotInsert).toBeLessThan(transition);
    expect(source).toContain("source_settings_version");
    expect(source).toContain("principal.userId");
    expect(source).toContain('response.status(409).json({ error: "seller_receiving_details_required" })');
  });
});
