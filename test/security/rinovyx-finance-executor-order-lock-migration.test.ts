import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  join(process.cwd(), "migrations/168_rinovyx_finance_executor_order_lock_privilege.cjs"),
  "utf8"
);

describe("RINOVYX finance executor order row-lock privilege migration 168", () => {
  it("grants only the immutable order key update privilege to the dedicated non-login deposit-verifier executor", () => {
    expect(migration).toContain(
      "GRANT UPDATE (order_id) ON public.orders TO infinyx_platform_deposit_verifier_executor"
    );
    expect(migration).not.toMatch(/GRANT\s+UPDATE\s+ON\s+public\.orders\s+TO\s+infinyx_app/i);
    expect(migration).not.toMatch(/GRANT\s+UPDATE\s+ON\s+public\.orders\s+TO\s+infinyx_platform_deposit_verifier_executor/i);
    expect(migration).toContain("dedicated non-login executor");
    expect(migration).toContain("OWNER TO infinyx_platform_deposit_verifier_executor");
    expect(migration).not.toContain("GRANT infinyx_platform_finance_executor TO infinyx_platform_deposit_verifier_executor");
    expect(migration).toContain("forward-only");
  });
});
