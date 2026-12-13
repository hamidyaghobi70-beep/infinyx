import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/082_rinovyx_restrict_buyer_order_case_function_execution.cjs");

describe("RINOVYX buyer order-case runtime grants migration 082", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("revokes database-wide PUBLIC execution and grants only the application runtime role", () => {
    const sql = sqlText();
    for (const signature of [
      "rinovyx_submit_buyer_order_case(bytea, text, text)",
      "rinovyx_get_buyer_order_cases(bytea)",
      "rinovyx_buyer_respond_to_order_case(bytea, uuid, text)"
    ]) {
      expect(sql).toContain(`REVOKE ALL ON FUNCTION public.${signature}`);
      expect(sql).toContain(`GRANT EXECUTE ON FUNCTION public.${signature}`);
    }
    expect(sql).toContain("FROM PUBLIC, infinyx_app");
    expect(sql).toContain("FROM infinyx_app");
    expect(sql).toContain("TO infinyx_app");
    expect(() => migration.down({ sql: (_statement: string) => undefined })).toThrow(/forward-only/);
  });
});
