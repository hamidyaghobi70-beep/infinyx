import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/086_infinyx_verified_tenant_membership_lookup.cjs");

describe("verified tenant membership lookup migration 086", () => {
  it("locks only an active membership for the transaction-bound verified principal", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");
    expect(sql).toContain("SECURITY DEFINER");
    expect(sql).toContain("SET search_path = pg_catalog, public");
    expect(sql).toContain("SET row_security = off");
    expect(sql).toContain("current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id");
    expect(sql).toContain("current_setting('app.user_id', true) IS DISTINCT FROM requested_internal_user_id::text");
    expect(sql).toContain("membership.internal_user_id = requested_internal_user_id");
    expect(sql).toContain("membership.status = 'active'");
    expect(sql).toContain("FOR SHARE");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.infinyx_get_active_tenant_membership(text, uuid) TO infinyx_app");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
