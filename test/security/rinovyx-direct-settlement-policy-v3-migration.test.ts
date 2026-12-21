import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/077_rinovyx_direct_settlement_commission_policy_v3.cjs");

describe("RINOVYX direct-settlement policy migration 077", () => {
  it("publishes a new immutable V3 without mutating V1/V2 history", () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    const sql = statements.join("\\n");

    expect(sql).toContain("pilot-2026-12-v3");
    expect(sql).toContain("bd926cf6d6ad09183b37d96dc00a7766743aef22561abc62127fbfc90b9672c0");
    expect(sql).toContain("pilot-2026-12-v2");
    expect(sql).toContain("terms_digest = '2143d86523bb7236f1c3f94ba375325cade1bdf27cc2cc492e263b7a0a7ab2aa'");
    expect(sql).toContain("SELECT 'pilot-2026-12-v3', category_code, rate_bps");
    expect(sql).toContain("gross_minor_units");
    expect(sql).toContain("commission_policy_version IN ('pilot-2026-12-v2', 'pilot-2026-12-v3')");
    expect(sql).toContain("gross_basis_policy AND NEW.commission_basis_minor_units IS NULL");
    expect(sql).not.toContain("UPDATE public.rinovyx_commission_policy_versions");
    expect(sql).not.toContain("DELETE FROM public.rinovyx_commission_category_rates");
    expect(() => migration.down({ sql: (statement: string) => statements.push(statement) }))
      .toThrow(/forward-only/);
  });
});
