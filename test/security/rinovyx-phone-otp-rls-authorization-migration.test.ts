import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/154_rinovyx_phone_otp_membership_rls_helper.cjs");

function migrationSql(): string {
  const statements: string[] = [];
  migration.up({ sql: (statement: string) => statements.push(statement) });
  return statements.join("\\n");
}

describe("RINOVYX OTP RLS authorization migration 154", () => {
  it("uses a narrowly scoped SECURITY DEFINER membership check", () => {
    const sql = migrationSql();
    expect(sql).toContain("SECURITY DEFINER");
    expect(sql).toContain("SET search_path=pg_catalog,public");
    expect(sql).toContain("SET row_security=off");
    expect(sql).toContain("current_setting('app.tenant_id',true)");
    expect(sql).toContain("current_setting('app.user_id',true)");
    expect(sql).toContain("membership.status='active'");
    expect(sql).toContain("membership.role IN ('owner','admin')");
  });

  it("removes direct membership-table reads from invoker-executed OTP RLS policies", () => {
    const sql = migrationSql();
    expect(sql).toContain("DROP POLICY IF EXISTS rinovyx_phone_otp_challenges_tenant_user_policy");
    expect(sql).toContain("DROP POLICY IF EXISTS rinovyx_phone_otp_events_tenant_user_read_policy");
    expect((sql.match(/AND public\\.rinovyx_phone_otp_actor_is_active_owner_admin\\(/g) ?? []).length).toBe(3);
    expect(sql).not.toContain("EXISTS (SELECT 1 FROM public.tenant_memberships membership");
  });

  it("grants only function execution and keeps the migration forward-only", () => {
    const sql = migrationSql();
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.rinovyx_phone_otp_actor_is_active_owner_admin(text,uuid) FROM PUBLIC");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_phone_otp_actor_is_active_owner_admin(text,uuid) TO infinyx_app");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
