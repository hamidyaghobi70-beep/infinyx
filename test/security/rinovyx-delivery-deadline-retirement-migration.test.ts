import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const migration = readFileSync(
  "migrations/159_rinovyx_retire_platform_delivery_deadline_management.cjs",
  "utf8"
);

describe("RINOVYX seller-buyer delivery agreement boundary", () => {
  it("revokes app execution of platform-imposed delivery deadlines, extensions and breach scoring", () => {
    expect(migration).toContain("rinovyx_request_seller_delivery_deadline_extension(uuid, integer, text, text)");
    expect(migration).toContain("rinovyx_accept_seller_delivery_deadline_extension(bytea, uuid, text)");
    expect(migration).toContain("rinovyx_record_overdue_seller_deliveries(integer)");
    expect(migration).toContain("FROM PUBLIC, infinyx_app");
    expect(migration).not.toContain("DROP TABLE");
    expect(migration).not.toContain("DELETE FROM");
    expect(migration).toContain("forward-only");
  });
});
