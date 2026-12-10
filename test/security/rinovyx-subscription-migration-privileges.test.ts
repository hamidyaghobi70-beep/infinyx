import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);

const subscriptionBillingMigration = require("../../migrations/047_rinovyx_subscription_billing_foundation.cjs");

describe("RINOVYX subscription billing privilege boundary", () => {
  it("keeps billing tables read-only to the ordinary application role until constrained executors exist", () => {
    const statements: string[] = [];
    subscriptionBillingMigration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\n");

    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("REVOKE ALL ON");
    expect(sql).toContain("TO infinyx_app");
    expect(sql).toContain("GRANT SELECT ON");

    for (const table of [
      "rinovyx_subscriptions",
      "rinovyx_subscription_invoices",
      "rinovyx_subscription_payment_attempts",
      "rinovyx_subscription_payment_events",
      "rinovyx_subscription_audit_events"
    ]) {
      expect(sql).toContain(table);
    }

    expect(sql).not.toMatch(/GRANT\s+(?:SELECT\s*,\s*)?INSERT\b[^;]*\bTO\s+infinyx_app/i);
    expect(sql).not.toMatch(/GRANT\s+UPDATE\b[^;]*\bTO\s+infinyx_app/i);
  });
});
