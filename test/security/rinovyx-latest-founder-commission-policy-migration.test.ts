import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/205_rinovyx_latest_founder_commission_policy_v6.cjs");

function migrationSql(): string {
  const statements: string[] = [];
  migration.up({ sql: (statement: string) => statements.push(statement) });
  return statements.join("\n");
}

describe("RINOVYX migration 205 — latest founder-approved commission policy v6", () => {
  it("publishes the exact V6 terms digest and immutable universal 700 bps category rates", () => {
    const sql = migrationSql();
    expect(sql).toContain("rinovyx-flat-7-percent-universal-categories-v6");
    expect(sql).toContain("4d2f6f4b1a6149df7a4c1af793f7e7a24f78d5fa3ed99106cd3d1c716e806957");
    expect((sql.match(/,700\)/g) ?? []).length).toBe(8);
    expect(sql).toContain("refusing unknown definition");
  });

  it("is forward-only", () => {
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/u);
  });
});
