import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../migrations/180_rinovyx_wallet_executor_column_privileges.cjs", import.meta.url),
  "utf8"
);

describe("RINOVYX wallet executor least-privilege hardening", () => {
  it("revokes all legacy table-wide reads before granting narrow columns", () => {
    expect(migration).toContain("REVOKE SELECT ON public.rinovyx_buyer_order_account_links");
    expect(migration).toContain("public.orders");
    expect(migration).toContain("public.rinovyx_deposit_order_snapshots");
    expect(migration).toContain("public.rinovyx_deposit_ledger_events");
    expect(migration).toContain("FROM infinyx_rinovyx_wallet_executor");
    expect(migration).toContain("GRANT SELECT (tenant_id,order_id,buyer_user_id)");
  });

  it("grants only the order, immutable fee snapshot and event fields required by wallet workflows", () => {
    expect(migration).toContain("GRANT SELECT (tenant_id,order_id,status,cancelled_at,order_origin)");
    expect(migration).toContain("GRANT SELECT (tenant_id,order_id,deposit_minor_units,currency_code,currency_minor_unit_exponent)");
    expect(migration).toContain("GRANT SELECT (tenant_id,order_id,event_id,event_type,amount_minor_units)");
  });

  it("does not grant access to bank transfer identifiers or private payment evidence", () => {
    expect(migration).not.toMatch(/GRANT SELECT \([^)]*(?:bank_transaction_id|bank_settled_at|destination_account_ref|transfer_reference|refund_reference|actor_user_id)[^)]*\)/iu);
    expect(migration).toContain("cannot read bank transfer identifiers");
  });

  it("is forward-only and fails closed when prerequisites are missing", () => {
    expect(migration).toContain("RINOVYX wallet executor privilege hardening prerequisites are missing");
    expect(migration).toContain("Migration 180 is forward-only");
  });
});
