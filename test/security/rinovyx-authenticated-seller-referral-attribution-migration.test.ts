import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/199_rinovyx_bind_seller_referral_to_authenticated_context.cjs");

describe("RINOVYX authenticated seller referral attribution migration 199", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("binds the referred owner and tenant to the authenticated transaction context", () => {
    const sql = sqlText();
    expect(sql).toContain("current_setting('app.user_id', true)");
    expect(sql).toContain("current_setting('app.tenant_id', true)");
    expect(sql).toContain("context_user_id IS DISTINCT FROM requested_referred_owner_user_id");
    expect(sql).toContain("context_tenant_id IS DISTINCT FROM requested_referred_tenant_id");
    expect(sql).toContain("EXCEPTION WHEN invalid_text_representation");
  });

  it("preserves invite validation, active-owner membership checks and append-only attribution", () => {
    const sql = sqlText();
    expect(sql).toContain("link.link_kind = 'seller_invite'");
    expect(sql).toContain("link.channel = 'seller_referral'");
    expect(sql).toContain("membership.role = 'owner'");
    expect(sql).toContain("membership.status = 'active'");
    expect(sql).toContain("ON CONFLICT (referred_tenant_id) DO NOTHING");
  });

  it("retains least-privilege function grants and forward-only history", () => {
    const sql = sqlText();
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.rinovyx_record_seller_referral_signup(varchar, text, uuid) FROM PUBLIC");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_record_seller_referral_signup(varchar, text, uuid) TO infinyx_app");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
