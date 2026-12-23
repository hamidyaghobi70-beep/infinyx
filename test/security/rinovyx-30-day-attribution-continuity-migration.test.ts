import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/160_rinovyx_30_day_storefront_attribution_continuity.cjs");

function migrationSql(): string {
  const statements: string[] = [];
  migration.up({ sql: (statement: string) => statements.push(statement) });
  return statements.join("\\n");
}

describe("RINOVYX 30-day storefront attribution continuity migration 160", () => {
  it("stores only immutable tenant-bound visitor digests and server-issued seller-social touches", () => {
    const sql = migrationSql();
    expect(sql).toContain("rinovyx_storefront_attribution_touches");
    expect(sql).toContain("visitor_digest_hex varchar(64)");
    expect(sql).toContain("visitor_digest_hex ~ '^[a-f0-9]{64}$'");
    expect(sql).toContain("expires_at = issued_at + interval '30 days'");
    expect(sql).toContain("FOREIGN KEY (tenant_id, link_id)");
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("BEFORE UPDATE OR DELETE");
    expect(sql).toContain("Storefront attribution touch evidence is immutable");
    expect(sql).toContain("REVOKE ALL ON public.rinovyx_storefront_attribution_touches FROM PUBLIC, infinyx_app");
  });

  it("records the validated seller-owned landing and 30-minute proof at one database timestamp", () => {
    const sql = migrationSql();
    expect(sql).toContain("rinovyx_issue_storefront_attribution_proof_with_continuity");
    expect(sql).toContain("tenant.storefront_status = 'published'");
    expect(sql).toContain("growth_link.disabled_at IS NULL");
    expect(sql).toContain("growth_link.channel = 'seller_social'");
    expect(sql).toContain("issued_at + interval '30 minutes'");
    expect(sql).toContain("issued_at + interval '30 days'");
    expect(sql).toContain("requested_visitor_digest_hex");
    expect(sql).toContain("clock_timestamp()");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.rinovyx_issue_storefront_attribution_proof(text, varchar, text)");
  });

  it("keeps the short proof single-use and falls back to the latest same-tenant touch within 30 days", () => {
    const sql = migrationSql();
    expect(sql).toContain("proof.consumed_at IS NULL");
    expect(sql).toContain("proof.expires_at > clock_timestamp()");
    expect(sql).toContain("FOR UPDATE OF proof, growth_link");
    expect(sql).toContain("acquisition_recorded_at = proof_row.issued_at");
    expect(sql).toContain("current_setting('app.rinovyx_attribution_visitor_digest', true)");
    expect(sql).toContain("touch.tenant_id = NEW.tenant_id");
    expect(sql).toContain("touch.visitor_digest_hex = requested_visitor_digest");
    expect(sql).toContain("touch.expires_at > clock_timestamp()");
    expect(sql).toContain("ORDER BY touch.issued_at DESC, touch.touch_id DESC");
    expect(sql).toContain("acquisition_recorded_at = touch_row.issued_at");
    expect(sql).toContain("Missing or unavailable evidence leaves provenance unknown");
  });

  it("passes only a digest through the trusted order writer and clears transaction-local context", () => {
    const sql = migrationSql();
    expect(sql).toContain("rinovyx_submit_encrypted_deposit_order_intent_with_attribution_continuity");
    expect(sql).toContain("requested_visitor_digest_hex ~ '^[a-f0-9]{64}$'");
    expect(sql).toContain("set_config('app.rinovyx_attribution_visitor_digest'");
    expect(sql).toContain("public.rinovyx_submit_encrypted_deposit_order_intent(");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.rinovyx_submit_encrypted_deposit_order_intent_with_attribution_continuity");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_submit_encrypted_deposit_order_intent_with_attribution_continuity");
  });

  it("is forward-only so historical attribution evidence cannot be removed", () => {
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/u);
  });
});
