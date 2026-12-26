import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/200_rinovyx_remove_retired_delivery_deadline_status_fields.cjs");

describe("RINOVYX retired delivery-deadline status fields migration 200", () => {
  function migrationSql(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\n");
  }

  it("removes the superseded 72-hour deadline and mutual-extension fields at the database boundary", () => {
    const sql = migrationSql();
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.rinovyx_get_public_order_status(requested_token_hash bytea)");
    expect(sql).not.toContain("sellerDeliveryDueAt");
    expect(sql).not.toContain("deadlineExtension");
    expect(sql).not.toContain("72 hours");
    expect(sql).not.toContain("rinovyx_delivery_deadline_extension_requests");
  });

  it("preserves the buyer's order-status, financial snapshot and item fields", () => {
    const sql = migrationSql();
    for (const field of [
      "'orderId'", "'status'", "'fulfillmentStatus'", "'buyerReceivedAt'",
      "'depositVerifiedAt'", "'currencyCode'", "'currencyMinorUnitExponent'",
      "'totalMinorUnits'", "'items'"
    ]) expect(sql).toContain(field);
    expect(sql).toContain("confirmation.expires_at > clock_timestamp()");
    expect(sql).toContain("octet_length(requested_token_hash) <> 32");
  });

  it("preserves the hardened function boundary and is forward-only", () => {
    const sql = migrationSql();
    expect(sql).toContain("SECURITY DEFINER");
    expect(sql).toContain("SET search_path = pg_catalog, public");
    expect(sql).toContain("SET row_security = off");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
