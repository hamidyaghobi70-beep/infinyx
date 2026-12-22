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

  it("anchors the buyer-visible 72-hour deadline to the authoritative deposit_verified timestamp", () => {
    const sql = sqlText();
    expect(sql).toContain("event.event_type = 'deposit_verified'");
    expect(sql).toContain("event.occurred_at + interval '72 hours'");
    expect(sql).not.toContain("orders.confirmed_at + interval '72 hours'");
    expect(sql).toContain("confirmation.expires_at > clock_timestamp()");
  });

  it("keeps the order status function private to the application boundary", () => {
    const sql = sqlText();
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.rinovyx_get_public_order_status(bytea) FROM PUBLIC");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_get_public_order_status(bytea) TO infinyx_app");
  });
});
