import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/089_infinyx_scoped_managed_membership_lock.cjs");

describe("scoped managed membership lock migration 089", () => {
  it("limits target membership locking to an active owner or admin in the bound tenant", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");
    expect(sql).toContain("SECURITY DEFINER");
    expect(sql).toContain("SET search_path = pg_catalog, public");
    expect(sql).toContain("SET row_security = off");
    expect(sql).toContain("current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id");
    expect(sql).toContain("current_setting('app.user_id', true)");
    expect(sql).toContain("actor.status = 'active'");
    expect(sql).toContain("actor.role IN ('owner', 'admin')");
    expect(sql).toContain("target.membership_id = requested_membership_id");
    expect(sql).toContain("target.internal_user_id IS NOT NULL");
    expect(sql).toContain("FOR UPDATE OF target");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.infinyx_lock_managed_tenant_membership(text, uuid) FROM PUBLIC");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.infinyx_lock_managed_tenant_membership(text, uuid) TO infinyx_app");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
