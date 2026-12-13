import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/088_infinyx_app_suspension_read_privilege.cjs");

describe("application merchant suspension lookup migration 088", () => {
  it("exposes only a tenant-bound suspension identifier through a definer function", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");
    expect(sql).toContain("SECURITY DEFINER");
    expect(sql).toContain("SET search_path = pg_catalog, public");
    expect(sql).toContain("SET row_security = off");
    expect(sql).toContain("current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id");
    expect(sql).toContain("suspension.tenant_id = requested_tenant_id");
    expect(sql).toContain("suspension.lifted_at IS NULL");
    expect(sql).toContain("FOR SHARE");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.infinyx_get_active_merchant_suspension(text) TO infinyx_app");
    expect(sql).not.toMatch(/GRANT\\s+SELECT\\s+ON\\s+public\\.rinovyx_merchant_service_suspensions/iu);
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
