import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/133_rinovyx_platform_service_fee_accounting_v1.cjs");

describe("RINOVYX universal 7% platform service-fee accounting migration 133", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\n");
  }

  it("publishes one wildcard 700-basis-point rate for current and future categories", () => {
    const sql = sqlText();
    expect(sql).toContain("rinovyx-platform-service-fee-7-percent-v1");
    expect(sql).toContain("category_code IN (");
    expect(sql).toContain("VALUES ('rinovyx-platform-service-fee-7-percent-v1', '*', 700)");
    expect(sql).toContain("rate.category_code IN (p.category_code, ''*'')");
    expect(sql).toContain("rinovyx_submit_encrypted_deposit_order_intent");
    expect(sql).toContain("rinovyx_quote_public_storefront_deposit");
  });

  it("recognizes the verified 7% fee immediately as platform revenue", () => {
    const sql = sqlText();
    expect(sql).toContain("'platform_fee_recognition'");
    expect(sql).toContain("'4110', 'RINOVYX platform service fee revenue', 'revenue'");
    expect(sql).toContain("'1100', 'Bank and payment clearing', 'asset'");
    expect(sql).toContain("immediately after verified receipt");
  });

  it("reverses only the platform fee and never books the seller's 93% remainder", () => {
    const sql = sqlText();
    expect(sql).toContain("'platform_fee_refund_obligation'");
    expect(sql).toContain("'4191', 'RINOVYX platform service fee refunds', 'contra_revenue'");
    expect(sql).toContain("'platform_fee_refund_completed'");
    expect(sql).toContain("must reverse the full 7 percent platform fee only");
    expect(sql).toContain("NEW.actor_type NOT IN ('admin', 'system')");
    expect(sql).toContain("Seller 93% is outside the RINOVYX ledger");
    expect(sql).not.toContain("seller_remaining_minor_units");
  });

  it("serializes concurrent refund events before ledger validation", () => {
    const sql = sqlText();
    expect(sql).toContain("CREATE FUNCTION public.lock_rinovyx_deposit_refund_order()");
    expect(sql).toContain("FOR UPDATE");
    expect(sql).toContain("CREATE TRIGGER rinovyx_00_platform_fee_refund_order_lock");
    expect(sql).toContain("WHEN (NEW.event_type IN ('refund_initiated', 'refund_completed'))");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.lock_rinovyx_deposit_refund_order() FROM PUBLIC, infinyx_app");
  });

  it("preserves historical accounting paths and is forward-only", () => {
    const sql = sqlText();
    expect(sql).toContain("'deposit_received'");
    expect(sql).toContain("'commission_settlement'");
    expect(sql).toContain("'commission_reversal'");
    expect(sql).toContain("Historical policy snapshots retain legacy deposit-liability accounting");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
