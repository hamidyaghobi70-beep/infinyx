import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const migration = require("../../migrations/162_rinovyx_rina_prospect_preferences.cjs");

describe("RINOVYX Rina prospect preferences migration 162", () => {
  function sqlText(): string {
    const statements: string[] = [];
    migration.up({ sql: (statement: string) => statements.push(statement) });
    return statements.join("\\n");
  }

  it("defaults seller discovery to disabled and constrains selected tracks", () => {
    const sql = sqlText();
    expect(sql).toContain("enabled boolean NOT NULL DEFAULT false");
    expect(sql).toContain("DEFAULT ARRAY['related_pages','buyer_intent']::text[]");
    expect(sql).toContain("cardinality(discovery_modes) BETWEEN 1 AND 2");
    expect(sql).toContain("discovery_modes <@ ARRAY['related_pages','buyer_intent']::text[]");
    expect(sql).toContain("array_position(discovery_modes,NULL) IS NULL");
    expect(sql).toContain("discovery_modes[1] <> discovery_modes[2]");
    expect(sql).toContain("PRIMARY KEY (tenant_id,user_id)");
  });

  it("enforces tenant and seller isolation with forced RLS", () => {
    const sql = sqlText();
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("current_setting('app.tenant_id',true)");
    expect(sql).toContain("current_setting('app.user_id',true)");
    expect(sql).toContain("WITH CHECK");
    expect(sql).toContain("REVOKE ALL ON public.rinovyx_rina_prospect_preferences FROM PUBLIC");
    expect(sql).toContain("GRANT SELECT,INSERT,UPDATE ON public.rinovyx_rina_prospect_preferences TO infinyx_app");
  });

  it("stores consent only and does not persist provider credentials or secrets", () => {
    const sql = sqlText();
    expect(sql).not.toMatch(/api[_-]?key|access[_-]?token|client[_-]?secret|credential/iu);
    expect(sql).toContain("created_at timestamptz NOT NULL DEFAULT clock_timestamp()");
    expect(sql).toContain("updated_at timestamptz NOT NULL DEFAULT clock_timestamp()");
  });

  it("supports rollback of the preferences table", () => {
    const statements: string[] = [];
    migration.down({ sql: (statement: string) => statements.push(statement) });
    expect(statements.join("\\n")).toContain("DROP TABLE public.rinovyx_rina_prospect_preferences");
  });
});
