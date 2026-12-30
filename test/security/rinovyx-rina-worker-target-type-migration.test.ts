import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/203_rinovyx_rina_worker_target_category_text_cast.cjs");

function migrationSql(): string {
  const statements: string[] = [];
  migration.up({ sql: (statement: string) => statements.push(statement) });
  return statements.join("\n");
}

describe("RINOVYX Rina worker target return-type correction migration 203", () => {
  it("replaces the function under its dedicated executor owner and casts category_code to text", () => {
    const sql = migrationSql();
    expect(sql).toContain("GRANT infinyx_rina_worker_executor TO CURRENT_USER");
    expect(sql).toContain("SET ROLE infinyx_rina_worker_executor");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.rinovyx_rina_worker_list_targets");
    expect(sql).toContain("SELECT p.category_code::text");
    expect(sql).toContain("SET row_security = on");
    expect(sql).toContain("RESET ROLE");
    expect(sql).toContain("REVOKE SET OPTION FOR infinyx_rina_worker_executor");
    expect(sql).toContain("REVOKE infinyx_rina_worker_executor FROM CURRENT_USER");
  });

  it("is forward-only", () => {
    expect(() => migration.down({ sql: () => undefined })).toThrow(
      /forward-only: the Rina worker target function return type correction must be preserved/
    );
  });
});
