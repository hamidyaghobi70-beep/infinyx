import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/148_rinovyx_universal_flat_7_percent_commission_policy.cjs");

describe("RINOVYX universal 7% commission migration 148", () => {
  const sqlText = () => {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  };
  it("sets a 7% default and rejects newly inserted non-7% category rates", () => {
    const sql = sqlText();
    expect(sql).toContain("ALTER COLUMN rate_bps SET DEFAULT 700");
    expect(sql).toContain("NEW.rate_bps IS DISTINCT FROM 700");
    expect(sql).toContain("NEW.policy_version NOT LIKE 'rinovyx-flat-7-percent-universal-categories-%'");
    expect(sql).toContain("BEFORE INSERT ON public.rinovyx_commission_category_rates");
  });
  it("validates order-item rate snapshots against their immutable policy row", () => {
    const sql = sqlText();
    expect(sql).toContain("NEW.commission_rate_bps IS DISTINCT FROM approved_rate");
    expect(sql).toContain("BEFORE INSERT OR UPDATE OF category_code, commission_rate_bps, commission_policy_version");
  });
  it("publishes the new seller terms and seeds all current categories at 700 bps", () => {
    const sql = sqlText();
    expect(sql).toContain("'rinovyx-flat-7-percent-universal-categories-v3'");
    expect(sql).toContain("'a6b3e79572299da0a16fb16c7629872f59197c12a729f1d693d3e3fb49c9ecd3'");
    expect(sql.match(/'rinovyx-flat-7-percent-universal-categories-v3', '[a-z_]+', 700/g)).toHaveLength(8);
  });
  it("preserves historical rows and keeps migration forward-only", () => {
    const sql = sqlText();
    expect(sql).not.toContain("UPDATE public.rinovyx_commission_category_rates");
    expect(sql).not.toContain("DELETE FROM public.rinovyx_commission_category_rates");
    expect(() => migration.down({ sql: () => undefined })).toThrow(/forward-only/);
  });
});
