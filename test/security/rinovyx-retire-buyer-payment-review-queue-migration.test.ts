import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/078_retire_buyer_payment_review_queue_for_direct_settlement.cjs");

describe("RINOVYX direct-settlement finance queue retirement migration 078", () => {
  it("preserves platform-finance authorization while returning no buyer-payment review work", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");

    expect(sql).toContain("GRANT infinyx_platform_finance_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE");
    expect(sql).toContain("GRANT CREATE ON SCHEMA public TO infinyx_platform_finance_executor");
    expect(sql).toContain("SET LOCAL ROLE infinyx_platform_finance_executor");
    expect(sql).toContain("REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor");
    expect(sql).toContain("RESET ROLE");
    expect(sql).toContain("REVOKE SET OPTION FOR infinyx_platform_finance_executor FROM CURRENT_USER");
    expect(sql.indexOf("GRANT CREATE ON SCHEMA public TO infinyx_platform_finance_executor")).toBeLessThan(sql.indexOf("SET LOCAL ROLE infinyx_platform_finance_executor"));
    const setRoleAt = sql.indexOf("\\n    SET LOCAL ROLE infinyx_platform_finance_executor;");
    const functionAt = sql.indexOf("\\n    CREATE OR REPLACE FUNCTION public.platform_list_due_commission_reviews(");
    const resetRoleAt = sql.indexOf("\\n    RESET ROLE;");
    const revokeCreateAt = sql.indexOf("\\n    REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor;");
    expect(setRoleAt).toBeGreaterThanOrEqual(0);
    expect(functionAt).toBeGreaterThan(setRoleAt);
    expect(resetRoleAt).toBeGreaterThan(functionAt);
    expect(revokeCreateAt).toBeGreaterThan(resetRoleAt);
    expect(sql.indexOf("REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor")).toBeLessThan(sql.indexOf("REVOKE SET OPTION FOR infinyx_platform_finance_executor FROM CURRENT_USER"));
    expect(sql).toContain("SECURITY DEFINER");
    expect(sql).toContain("current_setting('app.user_id', true)");
    expect(sql).toContain("permission.permission_key = 'platform.finance.settlement.read'");
    expect(sql).toContain("RETURN '[]'::jsonb");
    expect(sql).not.toContain("FROM public.rinovyx_commission_suspension_outbox");
    expect(sql).not.toContain("FROM public.rinovyx_order_payment_receipts");
    expect(sql).toContain("Historical outbox rows are retained");
  });

  it("cannot be rolled back to re-expose buyer payment attestations as platform finance work", () => {
    const statements: string[] = [];
    expect(() => migration.down({ sql: (statement: string) => statements.push(statement) }))
      .toThrow(/forward-only/);
  });
});
