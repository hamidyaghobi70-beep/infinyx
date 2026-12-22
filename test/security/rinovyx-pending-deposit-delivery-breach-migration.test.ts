import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/146_rinovyx_breach_scan_pending_deposit_orders.cjs");

describe("RINOVYX pending-deposit seller delivery breach migration 146", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("starts the breach clock at deposit approval even before seller acceptance", () => {
    const sql = sqlText();
    expect(sql).toContain("orders.status IN ('draft', 'confirmed')");
    expect(sql).toContain("deposit.verified_at + interval '72 hours'");
    expect(sql).toContain("event.event_type = 'deposit_verified'");
    expect(sql).toContain("orders.cancelled_at IS NULL");
    expect(sql).toContain("rejected.event_type = 'seller_rejected'");
    expect(sql).toContain("delivered.event_type = 'seller_notice'");
    expect(sql).toContain("FOR UPDATE OF orders SKIP LOCKED");
    expect(sql).toContain("ON CONFLICT (tenant_id, order_id) DO NOTHING");
  });

  it("preserves the worker function's restricted execution grant", () => {
    const sql = sqlText();
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.rinovyx_record_overdue_seller_deliveries(integer) FROM PUBLIC");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_record_overdue_seller_deliveries(integer) TO infinyx_app");
  });

  it("keeps the migration forward-only", () => {
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
