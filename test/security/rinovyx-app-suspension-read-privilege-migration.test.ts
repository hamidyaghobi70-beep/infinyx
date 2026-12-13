import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/088_infinyx_app_suspension_read_privilege.cjs");

describe("application merchant suspension read privilege migration 088", () => {
  it("grants tenant-RLS-protected reads without mutation rights", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");
    expect(sql).toContain("GRANT SELECT ON public.rinovyx_merchant_service_suspensions TO infinyx_app");
    expect(sql).not.toMatch(/GRANT\\s+(?:ALL|INSERT|UPDATE|DELETE).*rinovyx_merchant_service_suspensions/iu);
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
