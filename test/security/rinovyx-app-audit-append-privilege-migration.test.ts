import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/087_infinyx_app_audit_append_privilege.cjs");

describe("application audit append privilege migration 087", () => {
  it("grants only append and returned event-id access to the application role", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");
    expect(sql).toContain("GRANT INSERT, SELECT (event_id)");
    expect(sql).toContain("ON public.security_audit_events TO infinyx_app");
    expect(sql).not.toMatch(/GRANT\\s+(?:ALL|SELECT|UPDATE|DELETE).*security_audit_events/iu);
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
