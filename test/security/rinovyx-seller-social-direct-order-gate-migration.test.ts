import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/106_rinovyx_require_seller_social_referral_for_direct_orders.cjs");

describe("RINOVYX seller-social direct-order gate migration 106", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("issues proof only for published stores and enabled seller_social growth links", () => {
    const sql = sqlText();
    expect(sql).toContain("tenant.storefront_status = 'published'");
    expect(sql).toContain("growth_link.disabled_at IS NULL");
    expect(sql).toContain("growth_link.channel = 'seller_social'");
    expect(sql).not.toContain("growth_link.channel IN ('seller_social','customer_referral'");
  });

  it("aborts every direct storefront order without a valid, unexpired, unused seller-social proof", () => {
    const sql = sqlText();
    expect(sql).toContain("A valid seller-social storefront referral is required");
    expect(sql).toContain("A storefront order must be bound to a customer and seller-social referral");
    expect(sql).toContain("IF NEW.customer_id IS NULL THEN");
    expect(sql).toContain("Seller-social storefront referral is invalid, expired or already used");
    expect(sql).toContain("USING ERRCODE = '42501'");
    expect(sql).toContain("proof.consumed_at IS NULL");
    expect(sql).toContain("proof.expires_at > clock_timestamp()");
    expect(sql).toContain("FOR UPDATE OF proof, growth_link");
    expect(sql).toContain("growth_link.channel = 'seller_social'");
    expect(sql).toContain("consumed_order_id = NEW.order_id");
  });

  it("preserves immutable seller-owned provenance and fails forward-only rollback", () => {
    const sql = sqlText();
    expect(sql).toContain("acquisition_class = 'seller_owned_channel'");
    expect(sql).toContain("acquisition_actor = 'seller'");
    expect(sql).toContain("acquisition_evidence_id = proof_row.link_id");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.rinovyx_apply_storefront_attribution_before_order_snapshot() FROM PUBLIC, infinyx_app");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
