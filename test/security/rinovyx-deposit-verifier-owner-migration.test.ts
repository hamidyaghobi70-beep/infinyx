import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/168_rinovyx_finance_executor_order_lock_privilege.cjs");

describe("RINOVYX deposit verifier owner migration 168", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("transfers the existing finance function through a temporary old-owner membership", () => {
    const sql = sqlText();
    expect(sql).toContain("GRANT infinyx_platform_deposit_verifier_executor TO infinyx_platform_finance_executor WITH SET TRUE, INHERIT FALSE");
    expect(sql).toContain("GRANT infinyx_platform_finance_executor TO CURRENT_USER WITH SET TRUE, INHERIT FALSE");
    expect(sql).toContain("SET LOCAL ROLE infinyx_platform_finance_executor");
    expect(sql).toContain("ALTER FUNCTION public.platform_verify_deposit_payment_declaration(uuid,uuid)");
    expect(sql).toContain("OWNER TO infinyx_platform_deposit_verifier_executor");
    expect(sql).toContain("RESET ROLE");
    expect(sql).toContain("REVOKE infinyx_platform_deposit_verifier_executor FROM infinyx_platform_finance_executor");
    expect(sql).toContain("REVOKE SET OPTION FOR infinyx_platform_finance_executor FROM CURRENT_USER");
    expect(sql).not.toContain("GRANT infinyx_platform_deposit_verifier_executor TO CURRENT_USER");
  });

  it("keeps the dedicated executor non-login and forward-only", () => {
    const sql = sqlText();
    expect(sql).toContain("CREATE ROLE infinyx_platform_deposit_verifier_executor NOLOGIN INHERIT BYPASSRLS");
    expect(sql).toContain("GRANT UPDATE (order_id) ON public.orders TO infinyx_platform_deposit_verifier_executor");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
