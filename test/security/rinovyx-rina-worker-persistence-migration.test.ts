import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../../migrations/164_rinovyx_rina_worker_persistence_boundary.cjs", import.meta.url),
  "utf8"
);

describe("Rina worker persistence migration security boundary", () => {
  it("uses RLS-checked SECURITY DEFINER functions with a non-bypass owner", () => {
    expect(migration.match(/LANGUAGE plpgsql\\s+SECURITY DEFINER/giu)).toHaveLength(2);
    expect(migration.match(/session_user\s*<>\s*'rinovyx_rina_worker'/giu)).toHaveLength(2);
    expect(migration.match(/SET\s+search_path\s*=\s*pg_catalog,\s*public/giu)).toHaveLength(2);
    expect(migration.match(/SET\s+row_security\s*=\s*on/giu)).toHaveLength(2);
    expect(migration.match(/rolsuper\s*=\s*false\s+AND\s+rolbypassrls\s*=\s*false/giu)).toHaveLength(2);
    expect(migration).not.toMatch(/row_security\s*=\s*off/iu);
    expect(migration).not.toMatch(/CREATE\s+ROLE/iu);
  });

  it("claims a rotating, bounded batch of enabled sellers with fulfillable products", () => {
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

  it("requires live seller opt-in before queue insertion and bounds evidence", () => {
    expect(migration).toContain("pref.enabled = true");
    expect(migration).toContain("jsonb_array_length(p_signals) > 100");
    expect(migration).toContain("octet_length(v_reasons::text) > 8192");
    expect(migration).toContain("review_state = 'pending'");
  });

  it("limits the worker through exact-login RLS policies and function execution", () => {
    expect(migration).toContain("rinovyx_rina_worker_preferences_read");
    expect(migration).toContain("rinovyx_rina_worker_products_read");
    expect(migration).toContain("rinovyx_rina_worker_tenants_read");
    expect(migration).toContain("rinovyx_rina_worker_leads_insert");
    expect(migration).toContain("rinovyx_rina_worker_leads_update");
    expect(migration).toContain("rinovyx_rina_worker_events_insert");
    expect(migration).toContain("event_type = 'discovered' AND actor_user_id IS NULL");
    expect(migration).toContain("FROM PUBLIC,infinyx_app");
    expect(migration).not.toMatch(/GRANT\s+.*BYPASSRLS/iu);
  });

  it("records automated discovery without falsely attributing it to the seller", () => {
    expect(migration).toContain("ALTER COLUMN actor_user_id DROP NOT NULL");
    expect(migration).toContain("v_lead_id,NULL,'discovered'");
    expect(migration).toContain('"actor_kind":"system_worker"');
    expect(migration).toContain("actor_user_id IS NOT NULL OR event_type = 'discovered'");
  });
});
