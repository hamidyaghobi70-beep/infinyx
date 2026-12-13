import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/091_infinyx_commission_assessment_app_privileges.cjs");

describe("commission assessment app privilege migration 091", () => {
  it("allows tenant-scoped assessment reads and inserts without mutation privileges", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");
    expect(sql).toContain("REVOKE ALL ON public.rinovyx_commission_assessments FROM PUBLIC");
    expect(sql).toContain("GRANT SELECT, INSERT ON public.rinovyx_commission_assessments TO infinyx_app");
    expect(sql).toContain("REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER");
    expect(sql).toContain("ON public.rinovyx_commission_assessments FROM infinyx_app");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
