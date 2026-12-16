import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/078_retire_buyer_payment_review_queue_for_direct_settlement.cjs");

describe("RINOVYX direct-settlement finance queue retirement migration 078", () => {
  it("preserves platform-finance authorization while returning no buyer-payment review work", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");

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
