import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/144_rinovyx_delivery_deadline_from_verified_deposit.cjs");

describe("RINOVYX verified-deposit delivery deadline migration 144", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("anchors the buyer-visible 72-hour deadline to the authoritative tenant-scoped deposit event", () => {
    const sql = sqlText();
    expect(sql).toContain("'sellerDeliveryDueAt'");
    expect(sql).toContain("event.event_type = 'deposit_verified'");
    expect(sql).toContain("event.occurred_at + interval '72 hours'");
    expect(sql).toContain("event.tenant_id = orders.tenant_id");
    expect(sql).toContain("event.order_id = orders.order_id");
    expect(sql).toContain("confirmation.expires_at > clock_timestamp()");
    expect(sql).not.toContain("orders.confirmed_at + interval '72 hours'");
  });

  it("keeps the public order-status function restricted to the application boundary", () => {
    const sql = sqlText();
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.rinovyx_get_public_order_status(bytea) FROM PUBLIC");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_get_public_order_status(bytea) TO infinyx_app");
    expect(sql).not.toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_get_public_order_status(bytea) TO PUBLIC");
  });

  it("keeps the correction forward-only", () => {
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
