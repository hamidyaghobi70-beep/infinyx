import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/158_rinovyx_retire_seller_remittance_database_functions.cjs");

function migrationSql(): string {
  const statements: string[] = [];
  migration.up({ sql: (statement: string) => statements.push(statement) });
  return statements.join("\n").replace(/\s+/gu, " ").toLowerCase();
}

describe("RINOVYX retired seller remittance database functions migration 158", () => {
  it("revokes all legacy seller-paid commission and payment-submission entry points", () => {
    const sql = migrationSql();
    for (const signature of [
      "platform_list_due_commission_reviews(uuid)",
      "platform_list_settlements(uuid)",
      "platform_list_payment_submissions(uuid)",
      "platform_get_payment_submission(uuid, uuid)",
      "platform_verify_payment(uuid, uuid)",
      "platform_reject_payment(uuid, uuid, text)"
    ]) {
      expect(sql).toContain(`revoke all on function public.${signature} from public, infinyx_app`);
    }
  });

  it("revokes legacy function privileges only while acting as their restricted finance owner", () => {
    const sql = migrationSql();
    expect(sql).toContain("grant infinyx_platform_finance_executor to current_user with set true, inherit false");
    expect(sql).toContain("set local role infinyx_platform_finance_executor");
    expect(sql).toContain("reset role");
    expect(sql).toContain("revoke set option for infinyx_platform_finance_executor from current_user");
    expect(sql.indexOf("set local role infinyx_platform_finance_executor")).toBeLessThan(
      sql.indexOf("revoke all on function public.platform_list_due_commission_reviews(uuid)")
    );
    expect(sql.indexOf("reset role")).toBeGreaterThan(
      sql.indexOf("revoke all on function public.platform_reject_payment(uuid, uuid, text)")
    );
  });

  it("revokes application access to legacy seller settlement and receivable tables", () => {
    const sql = migrationSql();
    for (const table of [
      "rinovyx_daily_settlement_statements",
      "rinovyx_daily_settlement_items",
      "rinovyx_daily_settlement_adjustment_allocations",
      "rinovyx_commission_adjustments",
      "rinovyx_commission_disputes",
      "rinovyx_commission_assessments",
      "rinovyx_store_commission_rate_rules",
      "rinovyx_commission_suspension_outbox",
      "rinovyx_merchant_service_suspensions",
      "rinovyx_financial_ledger",
      "rinovyx_settlement_payment_submissions"
    ]) {
      expect(sql).toContain(`public.${table}`);
    }
    expect(sql).toContain("from public, infinyx_app");
  });

  it("does not revoke the current buyer deposit and platform refund paths", () => {
    const sql = migrationSql();
    expect(sql).not.toContain("platform_list_deposit_declarations");
    expect(sql).not.toContain("platform_verify_deposit_payment_declaration");
    expect(sql).not.toContain("platform_list_refunds");
    expect(sql).not.toContain("platform_verify_refund");
  });

  it("is forward-only", () => {
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
