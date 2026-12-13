import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/084_rinovyx_trusted_storefront_attribution.cjs");

describe("RINOVYX trusted storefront attribution migration 084", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("stores only tenant-bound, expiring proof digests with single-use consumption", () => {
    const sql = sqlText();
    expect(sql).toContain("proof_digest_hex varchar(64) PRIMARY KEY");
    expect(sql).toContain("expires_at > issued_at AND expires_at <= issued_at + interval '30 minutes'");
    expect(sql).toContain("consumed_at IS NULL AND consumed_order_id IS NULL");
    expect(sql).toContain("FOR UPDATE OF proof, growth_link");
    expect(sql).toContain("consumed_order_id = NEW.order_id");
    expect(sql).toContain("ALTER FUNCTION public.validate_order_item_totals() SECURITY DEFINER");
    expect(sql).toContain("ALTER FUNCTION public.validate_order_item_totals() SET search_path = pg_catalog, public");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.validate_order_item_totals() FROM PUBLIC, infinyx_app");
    expect(sql).toContain("rinovyx_issue_storefront_attribution_proof");
  });

  it("allows only seller-owned referral channels and binds proof to the published tenant", () => {
    const sql = sqlText();
    expect(sql).toContain("tenant.storefront_status = 'published'");
    expect(sql).toContain("growth_link.disabled_at IS NULL");
    expect(sql).toContain("growth_link.channel IN ('seller_social','customer_referral','seller_referral','partner','offline_qr')");
    expect(sql).toContain("proof.tenant_id = NEW.tenant_id");
    expect(sql).toContain("acquisition_class = 'seller_owned_channel'");
    expect(sql).toContain("acquisition_actor = 'seller'");
  });

  it("does not accept seller-entered CRM campaign codes as attribution proof", () => {
    const sql = sqlText();
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.rinovyx_record_seller_campaign_acquisition");
    expect(sql).toContain("RETURN false");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_record_seller_campaign_acquisition(text, uuid, uuid) TO infinyx_app");
  });

  it("preserves the encrypted order path, optional unknown fallback, and forward-only evidence", () => {
    const sql = sqlText();
    expect(sql).toContain("requested_attribution_proof_digest text");
    expect(sql).toContain("requested_attribution_proof_digest ~");
    expect(sql).toContain("public.rinovyx_submit_encrypted_direct_settlement_order_intent(\n        requested_slug, buyer_name, buyer_email, buyer_phone, buyer_notes,");
    expect(sql).toContain("REVOKE ALL ON public.rinovyx_storefront_attribution_proofs FROM PUBLIC, infinyx_app");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
