import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/131_rinovyx_manual_deposit_admin_review.cjs");

describe("RINOVYX manual deposit admin review migration 131", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("allows V1 admin verification without fabricated bank evidence while preserving provider evidence", () => {
    const sql = sqlText();
    expect(sql).toContain("(actor_type = 'admin' AND bank_transaction_id IS NULL AND bank_settled_at IS NULL)");
    expect(sql).toContain("(actor_type IN ('bank', 'system') AND bank_transaction_id IS NOT NULL AND bank_settled_at IS NOT NULL)");
    expect(sql).toContain("NEW.actor_type IN ('bank', 'system')");
    expect(sql).toContain("NEW.actor_type = 'admin'");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.validate_rinovyx_deposit_ledger_event()");
  });

  it("provides role-scoped queue, detail, verify and reject functions with audited immutable review evidence", () => {
    const sql = sqlText();
    expect(sql).toContain("platform_list_deposit_payment_declarations");
    expect(sql).toContain("platform_get_deposit_payment_declaration");
    expect(sql).toContain("platform_verify_deposit_payment_declaration");
    expect(sql).toContain("platform_reject_deposit_payment_declaration");
    expect(sql).toContain("platform.finance.payment.read");
    expect(sql).toContain("platform.finance.payment.verify");
    expect(sql).toContain("platform.finance.payment.reject");
    expect(sql).toContain("rinovyx_deposit_declaration_reviews");
    expect(sql).toContain("manual_deposit_verified");
    expect(sql).toContain("manual_deposit_rejected");
    expect(sql).toContain("REVOKE ALL ON public.rinovyx_deposit_declaration_reviews FROM PUBLIC, infinyx_app");
    expect(sql).toContain("TO infinyx_platform_finance_executor");
  });

  it("is forward-only and never interprets a buyer declaration as a verified deposit", () => {
    const sql = sqlText();
    expect(sql).toContain("actor_type, actor_user_id, occurred_at");
    expect(sql).toContain("'admin', p_actor_user_id, clock_timestamp()");
    expect(sql).toContain("payment_reported");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
