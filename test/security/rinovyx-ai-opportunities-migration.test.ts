import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/040_rinovyx_ai_opportunities.cjs");

describe("RINOVYX AI opportunity migration", () => {
  it("exports up/down functions", () => {
    expect(typeof migration.up).toBe("function");
    expect(typeof migration.down).toBe("function");
  });

  it("creates tenant-scoped opportunity storage with forced RLS", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\n");
    expect(sql).toContain("UNIQUE (tenant_id, source, source_id)");
    expect(sql).toContain("score BETWEEN 0 AND 100");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("current_setting('app.tenant_id', true)");
  });

  it("drops only the non-financial opportunity table on rollback", () => {
    const statements: string[] = [];
    migration.down({ sql: (statement: string) => statements.push(statement) });
    expect(statements.join("\n")).toContain("DROP TABLE rinovyx_ai_opportunities");
  });
});
