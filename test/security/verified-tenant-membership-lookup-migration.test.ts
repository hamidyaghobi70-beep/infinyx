import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/086_infinyx_verified_tenant_membership_lookup.cjs");

describe("verified tenant membership lookup migration 086", () => {
  it("locks only the membership bound to both transaction-scoped verified contexts", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");
    expect(sql).toContain("public.infinyx_get_active_tenant_membership");
    expect(sql).toContain("SECURITY DEFINER");
    expect(sql).toContain("SET search_path = pg_catalog, public");
    expect(sql).toContain("SET row_security = off");
    expect(sql).toContain("current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id");
    expect(sql).toContain("current_setting('app.user_id', true) IS DISTINCT FROM requested_internal_user_id::text");
    expect(sql).toContain("membership.status = 'active'");
    expect(sql).toContain("membership.user_id = requested_internal_user_id::text");
    expect(sql).not.toContain("membership.internal_user_id = requested_internal_user_id");
    expect(sql).toContain("FOR SHARE");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.infinyx_get_active_tenant_membership(text, uuid) FROM PUBLIC");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.infinyx_get_active_tenant_membership(text, uuid) TO infinyx_app");
  });

  it("does not restore direct runtime access to membership rows", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");
    expect(sql).not.toMatch(/GRANT\\s+SELECT\\s+ON\\s+public\\.tenant_memberships\\s+TO\\s+infinyx_app/iu);
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
