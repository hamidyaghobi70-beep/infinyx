import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../migrations/130_rinovyx_order_seller_receiving_snapshot.cjs", import.meta.url),
  "utf8"
);

describe("RINOVYX accepted-order seller receiving snapshot migration", () => {
  it("creates one immutable tenant/order-bound snapshot with encrypted fields only", () => {
    expect(migration).toContain("PRIMARY KEY (tenant_id, order_id)");
    expect(migration).toContain("REFERENCES public.orders(tenant_id, order_id) ON DELETE RESTRICT");
    expect(migration).toContain("account_holder_name_ciphertext text");
    expect(migration).toContain("card_number_ciphertext text");
    expect(migration).toContain("iban_ciphertext text");
    expect(migration).toContain("source_settings_version bigint");
    expect(migration).toContain("rinovyx_order_seller_receiving_snapshot_immutable");
    expect(migration).toContain("BEFORE TRUNCATE ON public.rinovyx_order_seller_receiving_snapshots");
    expect(migration).toContain("Accepted-order seller receiving instructions are immutable");
    expect(migration).toContain("Refusing to remove accepted-order seller receiving snapshots");
    expect(migration).not.toMatch(/\\b(card_number|iban|account_holder_name)\\s+text\\b/u);
  });

  it("enforces tenant RLS and limits buyer disclosure to the matching accepted order token", () => {
    expect(migration).toContain("ENABLE ROW LEVEL SECURITY");
    expect(migration).toContain("FORCE ROW LEVEL SECURITY");
    expect(migration).toContain("current_setting('app.tenant_id', true)");
    expect(migration).toContain("rinovyx_order_seller_receiving_snapshot_tenant_scope");
    expect(migration).toContain("confirmation.token_hash = requested_token_hash");
    expect(migration).toContain("confirmation.expires_at > clock_timestamp()");
    expect(migration).toContain("PERFORM set_config('app.tenant_id', credential_row.tenant_id, true)");
    expect(migration).toContain("order_row.order_origin <> 'storefront'");
    expect(migration).toContain("order_row.status NOT IN ('confirmed','fulfilled')");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.rinovyx_get_buyer_seller_receiving_instructions(bytea) FROM PUBLIC");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_get_buyer_seller_receiving_instructions(bytea) TO infinyx_app");
  });
});
