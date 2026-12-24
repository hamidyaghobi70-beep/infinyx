import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(new URL("../../migrations/178_rinovyx_buyer_fee_checkout_quote.cjs", import.meta.url), "utf8");

describe("RINOVYX buyer fee checkout quote migration", () => {
  it("requires secure order-claim and internal wallet prerequisites", () => {
    expect(migration).toContain("infinyx_rinovyx_wallet_executor");
    expect(migration).toContain("rinovyx_buyer_order_account_links");
    expect(migration).toContain("rinovyx_deposit_order_snapshots");
    expect(migration).toContain("GRANT SELECT (order_id,buyer_user_id,tenant_id)");
    expect(migration).toContain("GRANT SELECT (tenant_id,order_id,deposit_minor_units,currency_code,currency_minor_unit_exponent)");
    expect(migration).toContain("GRANT SELECT (tenant_id,order_id,event_type)");
    expect(migration).not.toContain("GRANT SELECT ON public.rinovyx_buyer_order_account_links");
    expect(migration).toContain("rinovyx_buyer_wallet_ledger_entries");
    expect(migration).toContain("rinovyx_buyer_wallet_reservations");
  });

  it("binds the quote exclusively to the authenticated buyer and claimed order", () => {
    expect(migration).toContain("current_setting('app.user_id', true)");
    expect(migration).toContain("link.buyer_user_id = actor");
    expect(migration).toContain("link.order_id = requested_order_id");
    expect(migration).toContain("link.tenant_id");
    expect(migration).toContain("order_row.order_origin = 'storefront'");
    expect(migration).toContain("order_row.status = 'draft'");
    expect(migration).toContain("order_row.cancelled_at IS NULL");
    expect(migration).toContain("SELECT (order_id,tenant_id,status,cancelled_at,order_origin)");
  });

  it("calculates gross fee, available credit, maximum offset and remaining fee from server-side ledger data", () => {
    expect(migration).toContain("snapshot.deposit_minor_units");
    expect(migration).toContain("credit_granted");
    expect(migration).toContain("credit_redeemed");
    expect(migration).toContain("reservation.status = 'reserved'");
    expect(migration).toContain("SELECT event.event_type FROM public.rinovyx_deposit_ledger_events");
    expect(migration).toContain("LEAST(snapshot_row.deposit_minor_units, available)");
    expect(migration).toContain("remainingFeeIfAppliedMinorUnits");
  });

  it("is read-only and has no bank, PSP, gateway or external-wallet dependency", () => {
    expect(migration).not.toMatch(/INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM|fetch\s*\(/iu);
    expect(migration).not.toMatch(/bank|psp|payment_provider|external_wallet|withdrawal|top.?up/iu);
    expect(migration).toContain("SECURITY DEFINER");
    expect(migration).toContain("SET search_path = pg_catalog, public");
    expect(migration).toContain("REVOKE ALL ON FUNCTION");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION");
  });

  it("keeps the migration forward-only", () => {
    expect(migration).toContain("exports.down = () =>");
    expect(migration).toContain("forward-only");
  });
});
