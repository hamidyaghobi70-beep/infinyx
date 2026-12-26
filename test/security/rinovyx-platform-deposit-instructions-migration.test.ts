import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/134_rinovyx_buyer_platform_deposit_instructions.cjs");

describe("RINOVYX buyer platform-deposit instructions migration 134", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("authorizes only an unexpired order-bound buyer credential and derives amount from the immutable snapshot", () => {
    const sql = sqlText();
    expect(sql).toContain("rinovyx_public_order_receipt_confirmations");
    expect(sql).toContain("credential_row.expires_at <= now_at");
    expect(sql).toContain("credential_row.confirmed_at IS NOT NULL");
    expect(sql).toContain("rinovyx_deposit_order_snapshots");
    expect(sql).toContain("rinovyx_deposit_ledger_events");
    expect(sql).toContain("event_type IN ('payment_reported', 'deposit_verified')");
    expect(sql).toContain("'deposit_declaration_already_submitted'");
    expect(sql).toContain("'amountMinorUnits', snapshot_row.deposit_minor_units::text");
    expect(sql).toContain("'currencyCode', snapshot_row.currency_code");
    expect(sql).not.toContain("card_number");
    expect(sql).not.toContain("iban");
  });

  it("uses a narrowly granted SECURITY DEFINER function and is forward-only", () => {
    const sql = sqlText();
    expect(sql).toContain("SECURITY DEFINER");
    expect(sql).toContain("SET search_path = pg_catalog, public");
    expect(sql).toContain("SET row_security = off");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.rinovyx_get_buyer_platform_deposit_instructions(bytea) FROM PUBLIC");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_get_buyer_platform_deposit_instructions(bytea) TO infinyx_app");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
