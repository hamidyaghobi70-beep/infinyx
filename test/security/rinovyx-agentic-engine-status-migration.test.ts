import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/099_rinovyx_agentic_engine_operation_status.cjs");

describe("RINOVYX agentic engine operation status migration 099", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("adds a read-only status lookup scoped to the authenticated tenant context", () => {
    const sql = sqlText();
    expect(sql).toContain("rinovyx_agentic_engine_get_status");
    expect(sql).toContain("RETURNS TABLE(operation_id varchar(200), state varchar(32), updated_at timestamptz)");
    expect(sql).toContain("current_setting('app.tenant_id', true) IS DISTINCT FROM requested_tenant_id");
    expect(sql).toContain("NULLIF(current_setting('app.user_id', true), '') IS NULL");
    expect(sql).toContain("WHERE operation.tenant_id = requested_tenant_id");
    expect(sql).toContain("AND operation.operation_id = requested_operation_id");
  });

  it("does not grant direct table access or expose operation payloads", () => {
    const sql = sqlText();
    expect(sql).toContain("SECURITY DEFINER");
    expect(sql).toContain("SET row_security = off");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.rinovyx_agentic_engine_get_status(text,varchar) FROM PUBLIC");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.rinovyx_agentic_engine_get_status(text,varchar) TO infinyx_app");
    expect(sql).not.toContain("SELECT operation.result");
    expect(sql).not.toContain("idempotency_key");
  });

  it("is forward-only to preserve recovery evidence", () => {
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
