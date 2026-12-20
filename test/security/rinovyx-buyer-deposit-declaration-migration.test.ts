import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/128_rinovyx_buyer_deposit_payment_declaration.cjs");

describe("RINOVYX buyer deposit payment declaration migration 128", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("binds the declaration to the order-bound buyer credential and derives tenant and amount", () => {
    const sql = sqlText();
    expect(sql).toContain("FROM public.rinovyx_public_order_receipt_confirmations");
    expect(sql).toContain("WHERE token_hash = requested_token_hash");
    expect(sql).toContain("FOR UPDATE");
    expect(sql).toContain("order_row.order_origin <> 'storefront'");
    expect(sql).toContain("FROM public.rinovyx_deposit_order_snapshots");
    expect(sql).toContain("expected_amount");
    expect(sql).not.toContain("requested_amount");
    expect(sql).not.toContain("requested_order_id");
  });

  it("writes a buyer declaration and payment_reported event atomically, never a bank verification", () => {
    const sql = sqlText();
    expect(sql).toContain("INSERT INTO public.rinovyx_deposit_payment_declarations");
    expect(sql).toContain("INSERT INTO public.rinovyx_deposit_ledger_events");
    expect(sql).toContain("'payment_reported'");
    expect(sql).toContain("'buyer'");
    expect(sql).not.toMatch(/INSERT INTO public\.rinovyx_deposit_ledger_events[\s\S]*?'deposit_verified'/u);
    expect(sql).toContain("payment_declaration_not_available");
    expect(sql).toContain("deposit_already_verified");
  });

  it("restricts execution to the application entry point and is forward-only", () => {
    const sql = sqlText();
    expect(sql).toContain("SECURITY DEFINER");
    expect(sql).toContain("SET search_path = pg_catalog, public");
    expect(sql).toContain("SET row_security = off");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.rinovyx_submit_buyer_deposit_payment_declaration");
    expect(sql).toContain("TO infinyx_app");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
