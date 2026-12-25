import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/074_rinovyx_due_commission_review_queue.cjs");

describe("RINOVYX due commission review queue migration 074", () => {
  it("keeps the due queue read-only and limited to platform finance", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");

    expect(sql).toContain("GRANT infinyx_platform_finance_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE");
    expect(sql).toContain("GRANT CREATE ON SCHEMA public TO infinyx_platform_finance_executor");
    expect(sql).toContain("SET LOCAL ROLE infinyx_platform_finance_executor");
    expect(sql).toContain("RESET ROLE");
    expect(sql).toContain("REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor");
    expect(sql.indexOf("GRANT CREATE ON SCHEMA public TO infinyx_platform_finance_executor")).toBeLessThan(sql.indexOf("SET LOCAL ROLE infinyx_platform_finance_executor"));
    expect(sql.indexOf("RESET ROLE")).toBeLessThan(sql.indexOf("REVOKE CREATE ON SCHEMA public FROM infinyx_platform_finance_executor"));
    expect(sql).toContain("REVOKE SET OPTION FOR infinyx_platform_finance_executor FROM CURRENT_USER");
    expect(sql.indexOf("SET LOCAL ROLE infinyx_platform_finance_executor")).toBeLessThan(sql.indexOf("CREATE FUNCTION public.platform_list_due_commission_reviews"));
    expect(sql.indexOf("RESET ROLE")).toBeLessThan(sql.indexOf("REVOKE SET OPTION FOR infinyx_platform_finance_executor"));
    expect(sql).toContain("GRANT SELECT");
    expect(sql).toContain("infinyx_platform_finance_executor");
    expect(sql).toContain("platform.finance.settlement.read");
    expect(sql).toContain("SECURITY DEFINER");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.platform_list_due_commission_reviews(uuid) FROM PUBLIC");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.platform_list_due_commission_reviews(uuid) TO infinyx_app");
    expect(sql).toContain("outbox.due_at <= clock_timestamp()");
    expect(sql).toContain("outbox.state IN ('pending', 'dead_letter')");
    expect(sql).toContain("ORDER BY outbox.due_at ASC");
    expect(sql).toContain("LIMIT 500");
  });

  it("returns only minimal finance-review metadata and does not perform enforcement", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");

    for (const field of [
      "'reviewId'", "'tenantId'", "'receiptId'", "'orderId'",
      "'customerPaymentReceivedAt'", "'reviewDueAt'",
      "'customerPaymentAmountMinorUnits'", "'currencyCode'",
      "'orderStatus'", "'reviewState'", "'lastErrorCode'"
    ]) {
      expect(sql).toContain(field);
    }
    expect(sql).not.toContain("buyer_email");
    expect(sql).not.toContain("buyer_phone");
    expect(sql).not.toContain("object_key");
    expect(sql).not.toContain("UPDATE public.orders");
    expect(sql).not.toContain("INSERT INTO public.rinovyx_merchant_service_suspensions");
    expect(sql).not.toContain("DELETE FROM");
  });

  it("binds the caller to the active platform-finance permission and is forward-only", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");

    expect(sql).toContain("current_setting('app.user_id', true)");
    expect(sql).toContain("staff.status = 'active'");
    expect(sql).toContain("account.status = 'active'");
    expect(sql).toContain("permission.permission_key = 'platform.finance.settlement.read'");
    expect(() => migration.down({ sql: (statement: string) => statements.push(statement) }))
      .toThrow(/forward-only/);
  });
});
