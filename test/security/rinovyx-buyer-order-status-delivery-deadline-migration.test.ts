import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/143_rinovyx_buyer_order_status_delivery_deadline.cjs");

describe("RINOVYX buyer order status 72-hour delivery deadline migration 143", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("derives the buyer-visible deadline from server-confirmed order time", () => {
    const sql = sqlText();
    expect(sql).toContain("'sellerDeliveryDueAt'");
    expect(sql).toContain("orders.confirmed_at + interval '72 hours'");
    expect(sql).toContain("orders.order_origin = 'storefront'");
    expect(sql).toContain("orders.status IN ('confirmed', 'fulfilled')");
    expect(sql).toContain("orders.confirmed_at IS NOT NULL");
    expect(sql).toContain("confirmation.expires_at > clock_timestamp()");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_get_public_order_status(bytea) TO infinyx_app");
    expect(sql).not.toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_get_public_order_status(bytea) TO PUBLIC");
  });

  it("keeps the migration forward-only", () => {
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
