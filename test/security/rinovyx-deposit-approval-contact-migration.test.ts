import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/145_rinovyx_deposit_approval_contact_and_buyer_status.cjs");

describe("RINOVYX deposit-approved order visibility and contact migration 145", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("unlocks buyer and seller contact only for the same non-cancelled order after deposit verification", () => {
    const sql = sqlText();
    expect(sql).toContain("orders.status IN ('draft', 'confirmed', 'fulfilled')");
    expect(sql).toContain("orders.cancelled_at IS NULL");
    expect(sql).toContain("event.event_type = 'deposit_verified'");
    expect(sql).toContain("event.tenant_id = orders.tenant_id");
    expect(sql).toContain("event.order_id = orders.order_id");
    expect(sql).toContain("credential_row.expires_at <= clock_timestamp()");
    expect(sql).toContain("tenant.business_delivery_address_ciphertext");
    expect(sql).toContain("'depositVerifiedAt'");
    expect(sql).toContain("'sellerDeliveryDueAt'");
  });

  it("removes public execution from all PII and buyer-status functions", () => {
    const sql = sqlText();
    for (const signature of [
      "rinovyx_get_storefront_buyer_contact_ciphertext(text, uuid)",
      "rinovyx_get_storefront_buyer_shipping_details_ciphertext(text, uuid)",
      "rinovyx_get_buyer_seller_contact(bytea)",
      "rinovyx_get_public_order_status(bytea)"
    ]) {
      expect(sql).toContain(`REVOKE ALL ON FUNCTION public.${signature} FROM PUBLIC`);
      expect(sql).toContain(`GRANT EXECUTE ON FUNCTION public.${signature} TO infinyx_app`);
    }
  });

  it("keeps the migration forward-only", () => {
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
