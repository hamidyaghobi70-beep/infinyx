import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../migrations/164_rinovyx_rina_worker_persistence_boundary.cjs", import.meta.url),
  "utf8"
);

describe("Rina worker persistence migration security boundary", () => {
  it("uses SECURITY INVOKER and checks the dedicated login in both functions", () => {
    expect(migration.match(/SECURITY INVOKER/giu)).toHaveLength(2);
    expect(migration.match(/session_user\s*<>\s*'rinovyx_rina_worker'/giu)).toHaveLength(2);
    expect(migration.match(/SET\s+search_path\s*=\s*pg_catalog,\s*public/giu)).toHaveLength(2);
    expect(migration).not.toMatch(/SECURITY DEFINER/iu);
    expect(migration).not.toMatch(/row_security\s*=\s*off/iu);
  });

  it("enumerates only enabled sellers with active fulfillable products", () => {
    expect(migration).toContain("pref.enabled = true");
    expect(migration).toContain("p.archived_at IS NULL");
    expect(migration).toContain("p.availability_status = 'active'");
    expect(migration).toContain("(p.stock_quantity IS NULL OR p.stock_quantity > 0)");
    expect(migration).toContain("LIMIT p_limit");
    expect(migration).toContain("last_discovery_at ASC NULLS FIRST");
    expect(migration).toContain("FOR UPDATE OF pref SKIP LOCKED");
    expect(migration).toContain("SET last_discovery_at = clock_timestamp()");
    expect(migration).toContain("rinovyx_rina_worker_preferences_claim");
  });

  it("requires live seller opt-in before queue insertion and bounds the evidence payload", () => {
    expect(migration).toContain("pref.enabled = true");
    expect(migration).toContain("jsonb_array_length(p_signals) > 100");
    expect(migration).toContain("octet_length(v_reasons::text) > 8192");
    expect(migration).toContain("review_state = 'pending'");
  });

  it("uses exact-login RLS policies instead of BYPASSRLS or definer privileges", () => {
    expect(migration).toContain("rinovyx_rina_worker_preferences_read");
    expect(migration).toContain("rinovyx_rina_worker_products_read");
    expect(migration).toContain("rinovyx_rina_worker_tenants_read");
    expect(migration).toContain("rinovyx_rina_worker_leads_insert");
    expect(migration).toContain("rinovyx_rina_worker_leads_update");
    expect(migration).toContain("rinovyx_rina_worker_events_insert");
    expect(migration).not.toMatch(/BYPASSRLS|CREATE\s+ROLE/iu);
    expect(migration).toContain("FROM PUBLIC,infinyx_app");
  });

  it("records system discovery events without falsely attributing them to the seller", () => {
    expect(migration).toContain("ALTER COLUMN actor_user_id DROP NOT NULL");
    expect(migration).toContain("v_lead_id,NULL,'discovered'");
    expect(migration).toContain('"actor_kind":"system_worker"');
    expect(migration).toContain("actor_user_id IS NOT NULL OR event_type = 'discovered'");
  });
});
