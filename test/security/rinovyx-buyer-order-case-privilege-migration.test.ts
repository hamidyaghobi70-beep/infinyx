import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/082_rinovyx_restrict_buyer_order_case_function_execution.cjs");

describe("RINOVYX buyer order-case privilege migration 082", () => {
  it("revokes PUBLIC execution and grants only the intended application runtime role", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\n");

    for (const signature of [
      "public.rinovyx_submit_buyer_order_case(bytea, text, text)",
      "public.rinovyx_get_buyer_order_cases(bytea)",
      "public.rinovyx_buyer_respond_to_order_case(bytea, uuid, text)"
    ]) {
      expect(sql).toContain(`REVOKE ALL ON FUNCTION ${signature}`);
      expect(sql).toContain(`GRANT EXECUTE ON FUNCTION ${signature}`);
      expect(sql).toContain("FROM PUBLIC, infinyx_app");
      expect(sql).toContain("TO infinyx_app");
    }
  });

  it("is forward-only and does not restore broad PUBLIC execution", () => {
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
