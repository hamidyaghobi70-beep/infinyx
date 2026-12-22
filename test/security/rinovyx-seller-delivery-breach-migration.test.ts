import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/143_rinovyx_seller_delivery_breach_evidence.cjs");

describe("RINOVYX 72-hour seller delivery breach migration 143", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("stores immutable, tenant-scoped negative seller-score evidence", () => {
    const sql = sqlText();
    expect(sql).toContain("CREATE TABLE public.rinovyx_seller_delivery_breaches");
    expect(sql).toContain("score_delta smallint NOT NULL DEFAULT -1 CHECK (score_delta = -1)");
    expect(sql).toContain("policy_version = 'seller-delivery-v1'");
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("BEFORE UPDATE OR DELETE");
    expect(sql).toContain("seller delivery breach evidence is append-only");
  });

  it("anchors the 72-hour clock to verified deposit approval and does not penalize orders predating policy activation", () => {
    const sql = sqlText();
    expect(sql).toContain("deposit.verified_at + interval '72 hours'");
    expect(sql).toContain("deposit.verified_at >= policy_effective_at");
    expect(sql).toContain("orders.status IN ('draft', 'confirmed', 'fulfilled')");
    expect(sql).toContain("rejected.event_type = 'seller_rejected'");
    expect(sql).toContain("policy_version = 'seller-delivery-v1'");
    expect(sql).toContain("effective_at timestamptz NOT NULL DEFAULT clock_timestamp()");
  });

  it("does not count a seller delivery notice recorded within the 72-hour deadline as a breach", () => {
    const sql = sqlText();
    expect(sql).toContain("delivered.event_type = 'seller_notice'");
    expect(sql).toContain("delivered.occurred_at <= deposit.verified_at + interval '72 hours'");
    expect(sql).toContain("FOR UPDATE OF orders SKIP LOCKED");
    expect(sql).toContain("ON CONFLICT (tenant_id, order_id) DO NOTHING");
  });

  it("keeps the breach scanner restricted to the runtime worker role", () => {
    const sql = sqlText();
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.rinovyx_record_overdue_seller_deliveries(integer) FROM PUBLIC");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_record_overdue_seller_deliveries(integer) TO infinyx_app");
  });
});
