import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../migrations/164_rinovyx_rina_worker_persistence_boundary.cjs", import.meta.url),
  "utf8"
);

describe("Rina worker persistence migration security boundary", () => {
  it("requires the dedicated login in both SECURITY DEFINER functions", () => {
    expect(migration).toMatch(/SECURITY DEFINER/iu);
    expect(migration.match(/session_user\s*<>\s*'rinovyx_rina_worker'/giu)).toHaveLength(2);
    expect(migration.match(/SET\s+search_path\s*=\s*pg_catalog,\s*public/giu)).toHaveLength(2);
    expect(migration.match(/SET\s+row_security\s*=\s*off/giu)).toHaveLength(2);
  });

  it("enumerates only enabled sellers with active fulfillable products", () => {
    expect(migration).toContain("pref.enabled = true");
    expect(migration).toContain("p.archived_at IS NULL");
    expect(migration).toContain("p.availability_status = 'active'");
    expect(migration).toContain("(p.stock_quantity IS NULL OR p.stock_quantity > 0)");
    expect(migration).toContain("LIMIT p_limit");
  });

  it("requires live seller opt-in before queue insertion and bounds the evidence payload", () => {
    expect(migration).toContain("pref.enabled = true");
    expect(migration).toContain("jsonb_array_length(p_signals) > 100");
    expect(migration).toContain("octet_length(v_reasons::text) > 8192");
    expect(migration).toContain("review_state = 'pending'");
  });

  it("does not grant either function to the application or public roles", () => {
    expect(migration).toContain("FROM PUBLIC,infinyx_app");
    expect(migration).not.toMatch(/GRANT\s+EXECUTE[\s\S]{0,160}rinovyx_rina_worker/iu);
    expect(migration).not.toMatch(/CREATE\s+ROLE/iu);
  });
});
